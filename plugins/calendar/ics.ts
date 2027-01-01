import type { Temporal } from "@js-temporal/polyfill";
import ICAL from "ical.js";
import { maxFile } from "./contract.ts";
import { add, CalendarError, check, clock, date, dayOf, type Fields, localTime, validZone } from "./model.ts";
import { lastDay } from "./recurrence.ts";

// Read plain jCal: don't register embedded timezone definitions globally, execute
// alarms, or retain remote resources, attendees or scheduling instructions.
type Property = [string, { tzid?: string }, string, unknown];
type Component = [string, Property[], Component[]];
const unsupported = "Use a simple daily, weekly, monthly or yearly repeat with an end date (UNTIL) or COUNT.";

// ical.js slices date values by position and normalizes invalid rule numbers.
// Check these before that information (notably an unexpected UTC offset) is lost.
function preflight(content: string) {
	const unfolded = content.trim().replace(/\r?\n[ \t]/g, "");
	// ical.js pops on any END, even a mismatched one. Don't lose nested events.
	const stack: string[] = [];
	for (const [, action, component] of unfolded.matchAll(/^(BEGIN|END):(.+)$/gim)) {
		const name = component.toUpperCase();
		if (action.toUpperCase() === "END") {
			if (stack.pop() !== name) throw new CalendarError("Mismatched BEGIN and END in the iCalendar file.");
		} else {
			if (name === "VEVENT" && (stack.length !== 1 || stack[0] !== "VCALENDAR"))
				throw new CalendarError("Place each VEVENT directly inside a VCALENDAR.");
			stack.push(name);
		}
	}
	return unfolded.replace(/^(?:DTSTART|DTEND|RRULE)[:;].*$/gim, (line) => {
		const colon = line.indexOf(":");
		const key = line.slice(0, colon).toUpperCase();
		const value = line.slice(colon + 1).toUpperCase();
		if (key.startsWith("RRULE")) {
			const parts = new Set<string>();
			for (const part of value.split(";")) {
				const [name, arg, extra] = part.split("=");
				if (
					!arg ||
					extra !== undefined ||
					parts.has(name) ||
					((name === "COUNT" || name === "INTERVAL") && !/^[1-9]\d*$/.test(arg)) ||
					(name === "UNTIL" && !/^\d{8}(T\d{6}Z?)?$/.test(arg))
				)
					throw new CalendarError(unsupported);
				parts.add(name);
			}
		} else {
			const isDate = /;VALUE="?DATE"?(;|$)/.test(key);
			if (
				!(isDate ? /^\d{8}$/ : /^\d{8}T\d{6}Z?$/).test(value) ||
				key.split(";TZID=").length > 2 ||
				key.split(";VALUE=").length > 2
			)
				throw new CalendarError("Use iCalendar dates or local/UTC times with an optional IANA time zone.");
		}
		return line.slice(0, colon + 1) + value;
	});
}

function when([, params, type, value]: Property, defaultZone: string) {
	const allDay = type === "date";
	if (typeof value !== "string" || (!allDay && (type !== "date-time" || !/:00Z?$/.test(value))))
		throw new CalendarError("Use dates or start and end times on whole minutes.");
	const utc = value.endsWith("Z");
	const zone = utc ? "UTC" : (params.tzid ?? defaultZone);
	if ((params.tzid !== undefined && (allDay || utc)) || !validZone(zone))
		throw new CalendarError("Use an IANA time zone such as Europe/Copenhagen, or UTC without a TZID.");
	return { allDay, zone, floating: !utc && !params.tzid, value: allDay ? value : value.slice(0, 16) };
}

function exactEnd(end: Temporal.ZonedDateTime) {
	// A wall-clock field can't represent the second instance of a repeated hour.
	const local = end.toPlainDateTime();
	if (end.second || !local.toZonedDateTime(end.timeZoneId).equals(end))
		throw new CalendarError("Cannot represent this end time exactly in the appointment's time zone.");
	return local.toString({ smallestUnit: "minute" });
}

function endTime(
	start: ReturnType<typeof when>,
	end: Property | undefined,
	duration: unknown,
	recurring: boolean,
	defaultZone: string,
) {
	if (end) {
		const to = when(end, defaultZone);
		if (duration !== undefined || start.allDay !== to.allDay || start.floating !== to.floating)
			throw new CalendarError("Use matching start and end types, and only one of DTEND or DURATION.");
		if (start.zone === to.zone) return to.value;
		return exactEnd(localTime(to.value, to.zone).withTimeZone(start.zone));
	}
	if (duration === undefined && start.allDay) return add(start.value, 1);
	if (typeof duration !== "string" || !/^\+?P(?:\d+W|(?:\d+D)?(?:T(?:\d+H)?(?:\d+M)?(?:\d+S)?)?)$/i.test(duration))
		throw new CalendarError("Include an end time (DTEND) or a positive DURATION for each timed appointment.");
	const span = clock.Duration.from(duration);
	if (start.allDay) {
		if (/T/i.test(duration)) throw new CalendarError("Use a whole number of days for all-day appointments.");
		return date(start.value).add(span).toString();
	}
	if (recurring && (span.days || span.weeks))
		throw new CalendarError("Use DTEND or an exact time duration for timed repeats.");
	return exactEnd(localTime(start.value, start.zone).add(span));
}

function repeat(fields: Fields, property: Property, budget: { remaining: number }) {
	if (property[2] !== "recur" || !property[3]) throw new CalendarError(unsupported);
	const rule = property[3] as Record<string, unknown>;
	const freq = String(rule.freq).toLowerCase();
	const weekday = ["", "MO", "TU", "WE", "TH", "FR", "SA", "SU"][date(fields.start).dayOfWeek];
	if (
		(freq !== "daily" && freq !== "weekly" && freq !== "monthly" && freq !== "yearly") ||
		Object.keys(rule).some((k) => !["freq", "count", "until", "interval", "wkst", "byday"].includes(k)) ||
		(rule.interval !== undefined && rule.interval !== 1) ||
		(rule.byday !== undefined && (freq !== "weekly" || rule.byday !== weekday)) ||
		(rule.count === undefined) === (rule.until === undefined)
	)
		throw new CalendarError(unsupported);
	fields.repeat = freq;
	if (typeof rule.count === "number") {
		budget.remaining -= rule.count;
		if (budget.remaining < 0) throw new CalendarError("Import up to 10,000 COUNT occurrences at once.");
		fields.until = lastDay(fields, rule.count);
	} else if (typeof rule.until === "string" && fields.allDay === (rule.until.length === 10)) {
		const until = rule.until;
		if (fields.allDay) fields.until = until;
		else {
			// UNTIL is an inclusive instant, not necessarily the day of an occurrence.
			const limit = until.endsWith("Z")
				? clock.Instant.from(until).toZonedDateTimeISO(fields.zone)
				: localTime(until, fields.zone);
			const day = limit.toPlainDate();
			const at = day.toPlainDateTime(fields.start.slice(11)).toZonedDateTime(fields.zone);
			fields.until = (at.epochMilliseconds > limit.epochMilliseconds ? day.subtract({ days: 1 }) : day).toString();
		}
	} else throw new CalendarError(unsupported);
}

function decode(props: Property[], defaultZone: string, budget: { remaining: number }): Fields {
	if (props.some(([key]) => ["recurrence-id", "rdate", "exdate", "exrule"].includes(key)))
		throw new CalendarError(
			"Cannot import repeat exceptions or overrides. Export those occurrences as separate appointments.",
		);
	function get(name: string) {
		const found = props.filter((p) => p[0] === name);
		if (found.length > 1) throw new CalendarError(`Only one ${name.toUpperCase()} per appointment is supported.`);
		return found[0];
	}
	function text(name: string) {
		const value = get(name)?.[3];
		return typeof value === "string" ? value : "";
	}
	const from = get("dtstart");
	if (!from) throw new CalendarError("An appointment is missing its start (DTSTART).");
	const start = when(from, defaultZone);
	const rule = get("rrule");
	const fields: Fields = {
		title: text("summary") || "Untitled appointment",
		location: text("location"),
		notes: text("description"),
		start: start.value,
		end: endTime(start, get("dtend"), get("duration")?.[3], !!rule, defaultZone),
		allDay: start.allDay,
		zone: start.zone,
		repeat: "none",
		until: "",
	};
	if (rule) repeat(fields, rule, budget);
	check(fields);
	return fields;
}

export function parseEvents(content: string, defaultZone: string): Fields[] {
	if (Buffer.byteLength(content) > maxFile) throw new CalendarError("Import up to 2 MiB at once.");
	try {
		const calendar = ICAL.parse(preflight(content)) as Component;
		if (calendar[0] !== "vcalendar" || calendar[1].some(([name, , , value]) => name === "version" && value !== "2.0"))
			throw new CalendarError("Choose an iCalendar 2.0 file (.ics).");
		const events = calendar[2].filter(([name]) => name === "vevent");
		if (!events.length || events.length > 2000)
			throw new CalendarError("Import between 1 and 2,000 appointments at once.");
		// COUNT needs iteration to skip invalid dates and times. Bound the entire import, not just each rule.
		const budget = { remaining: 10000 };
		return events.map(([, props]) => decode(props, defaultZone, budget));
	} catch (e) {
		if (e instanceof CalendarError) throw e;
		throw new CalendarError("Could not read this iCalendar file. Check the dates, times and repeat rules.");
	}
}

// Supply observances for the exported range so clients without an IANA database
// can follow the same wall-clock series through offset changes (RFC 5545 §3.6.5).
function timeZone(zone: string, years: Set<number>): Component {
	const observances: Component[] = [];
	for (const year of [...years].sort((a, b) => a - b)) {
		const first = date({ year, month: 1, day: 1 }).toZonedDateTime(zone);
		let at: Temporal.ZonedDateTime | null = first.subtract({ seconds: 1 });
		if (years.has(year - 1)) at = at.getTimeZoneTransition("next");
		while (at && at.year <= year) {
			const before = at.subtract({ seconds: 1 });
			const onset = before.toPlainDateTime().add({ seconds: 1 }).toString();
			observances.push([
				at.offsetNanoseconds > before.offsetNanoseconds ? "daylight" : "standard",
				[
					["dtstart", {}, "date-time", onset],
					["tzoffsetfrom", {}, "utc-offset", before.offset],
					["tzoffsetto", {}, "utc-offset", at.offset],
				],
				[],
			]);
			at = at.getTimeZoneTransition("next");
		}
	}
	return ["vtimezone", [["tzid", {}, "text", zone]], observances];
}

export function encodeEvents(items: { id: string; fields: Fields }[]): string {
	const zones = new Map<string, Set<number>>();
	const now = clock.Now.instant().toString({ smallestUnit: "second" });
	const events: Component[] = items.map(({ id, fields: f }) => {
		check(f);
		const props: Property[] = [
			["uid", {}, "text", `${id}@catherder.calendar`],
			["dtstamp", {}, "date-time", now],
			["summary", {}, "text", f.title],
		];
		if (f.location) props.push(["location", {}, "text", f.location]);
		if (f.notes) props.push(["description", {}, "text", f.notes]);
		const utc = f.zone === "UTC";
		if (!f.allDay && !utc) {
			const years = zones.get(f.zone) ?? new Set<number>();
			const first = date(dayOf(f.start));
			const end = date(dayOf(f.end));
			const last = f.until ? date(f.until).add(first.until(end)) : end;
			if (last.year > 9999) throw new CalendarError("Choose a series that ends by the year 9999.");
			for (let year = first.year; year <= last.year; year++) years.add(year);
			zones.set(f.zone, years);
		}
		for (const [name, value] of [
			["dtstart", f.start],
			["dtend", f.end],
		]) {
			if (f.allDay) props.push([name, {}, "date", value]);
			else props.push([name, utc ? {} : { tzid: f.zone }, "date-time", value + (utc ? ":00Z" : ":00")]);
		}
		if (f.repeat !== "none") {
			const until = f.allDay
				? f.until
				: date(f.until).add({ days: 1 }).toZonedDateTime(f.zone).subtract({ seconds: 1 }).toInstant().toString();
			if (until.startsWith("+")) throw new CalendarError("The repeat end must fit in the year 9999 in UTC.");
			props.push(["rrule", {}, "recur", { freq: f.repeat.toUpperCase(), until }]);
		}
		return ["vevent", props, []];
	});
	const definitions = [...zones].map(([zone, years]) => timeZone(zone, years));
	return ICAL.stringify([
		"vcalendar",
		[
			["version", {}, "text", "2.0"],
			["prodid", {}, "text", "-//Catherder//Calendar//EN"],
		],
		[...definitions, ...events],
	]).replace(/\r(?!\n)/g, "");
}
