import { parse } from "parse5";
import { CalendarError, check, clock, dayOf, type Fields, localTime, stamp, validDay, validZone } from "./model.ts";
import type { Remote } from "./providers.ts";

export type Row = Record<string, unknown>;

function invalid(): never {
	throw new CalendarError("The calendar service returned incomplete or unsupported data. Sync before retrying.");
}

export function row(value: unknown): Row {
	if (!value || typeof value !== "object" || Array.isArray(value)) invalid();
	return value as Row;
}

export function rows(value: unknown): Row[] {
	if (!Array.isArray(value)) invalid();
	return value.map(row);
}

export function text(value: unknown): string {
	if (value == null) return "";
	return typeof value === "string" ? value : invalid();
}

function link(google: boolean, value: unknown) {
	const url = URL.parse(text(value));
	const hosts = google
		? ["calendar.google.com", "www.google.com"]
		: ["outlook.office365.com", "outlook.office.com", "outlook.live.com", "outlook.cloud.microsoft"];
	return url &&
		url.protocol === "https:" &&
		!url.username &&
		!url.password &&
		!url.port &&
		hosts.includes(url.hostname)
		? url.href
		: "";
}

// Google descriptions may contain markup; Graph even wraps plain notes in HTML.
// Extract text only. Never return nodes, styles, URLs or HTML for rendering.
function description(google: boolean, raw: Row) {
	const body = row(raw.body ?? {});
	const source = text(google ? raw.description : body.content);
	if (!source || (google ? !/[<&]/.test(source) : text(body.contentType).toLowerCase() === "text"))
		return { notes: source, rich: false };
	let notes = "";
	let rich = false;
	const stack = parse(source).childNodes.slice().reverse();
	while (stack.length) {
		const node = stack.pop()!;
		if ("value" in node) notes += node.value;
		if (!("tagName" in node) || /^(head|script|style|template|noscript)$/.test(node.tagName)) continue;
		if (node.tagName === "br" || (/^(p|div|li|tr)$/.test(node.tagName) && notes && !notes.endsWith("\n")))
			notes += "\n";
		if (!/^(html|body|p|div|br)$/.test(node.tagName) || node.attrs.length) rich = true;
		for (let i = node.childNodes.length - 1; i >= 0; i--) stack.push(node.childNodes[i]);
	}
	return { notes: notes.trim(), rich };
}

function instant(value: Row) {
	const dt = text(value.dateTime);
	if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d/.test(dt)) invalid();
	if (/(?:Z|[+-]\d\d:\d\d)$/i.test(dt)) return clock.Instant.from(dt);
	const zone = text(value.timeZone);
	if (!validZone(zone)) invalid();
	return localTime(dt, zone).toInstant();
}

function schedule(google: boolean, raw: Row) {
	const first = row(raw.start);
	const last = row(raw.end);
	const allDay = google ? first.date != null : raw.isAllDay === true;
	if (allDay) {
		// All-day events are floating dates. In particular never convert Outlook's
		// midnight through originalStartTimeZone (often a Windows zone name).
		const day = (value: Row) => {
			const d = google ? text(value.date) : dayOf(text(value.dateTime));
			if (!validDay(d)) invalid();
			return d;
		};
		return { start: day(first), end: day(last), zone: "UTC", allDay, approximate: false };
	}
	const a = instant(first);
	const b = instant(last);
	if (clock.Instant.compare(b, a) < 0) invalid();
	const approximate = a.equals(b) || [a, b].some((t) => t.epochNanoseconds % 60_000_000_000n !== 0n);
	let zone = google && validZone(text(first.timeZone)) ? text(first.timeZone) : "UTC";
	// The editor resolves a repeated wall time to the earlier offset. For the
	// second occurrence display UTC instead, keeping the actual instants intact.
	if (
		zone !== "UTC" &&
		[a, b].some((time) => {
			const local = time.toZonedDateTimeISO(zone);
			return local.offset !== localTime(stamp(local), zone).offset;
		})
	)
		zone = "UTC";
	const start = stamp(a.toZonedDateTimeISO(zone));
	let end = stamp(b.toZonedDateTimeISO(zone));
	// CalendarView can include zero-duration appointments. Give them a visible minute.
	if (start === end) end = stamp(b.toZonedDateTimeISO(zone).add({ minutes: 1 }));
	return { start, end, zone, allDay, approximate };
}

function reason(google: boolean, raw: Row, guests: Row[]) {
	if (
		raw.recurrence ||
		raw.recurringEventId ||
		raw.originalStartTime ||
		raw.seriesMasterId ||
		raw.originalStart ||
		(!google && raw.type !== "singleInstance")
	)
		return "Recurring events and exceptions are read-only.";
	const meeting = "Meetings and invitations are read-only.";
	const special = "Special events are read-only.";
	if (guests.length) return meeting;
	if (google) {
		// Omitted organizer.self means false, even on a primary calendar.
		if (row(raw.organizer ?? {}).self !== true || raw.attendeesOmitted || raw.hangoutLink || raw.conferenceData)
			return meeting;
		if (
			raw.eventType !== "default" ||
			raw.locked ||
			raw.privateCopy ||
			raw.endTimeUnspecified ||
			raw.status !== "confirmed"
		)
			return special;
	} else {
		// Graph returns an attendees array even when no one is invited.
		const response = row(raw.responseStatus ?? {}).response;
		if (
			raw.isOrganizer !== true ||
			!raw.attendees ||
			raw.hideAttendees ||
			raw.isDraft ||
			(response && response !== "organizer" && response !== "none") ||
			raw.isOnlineMeeting !== false ||
			raw.onlineMeeting ||
			raw.onlineMeetingUrl ||
			(raw.onlineMeetingProvider && raw.onlineMeetingProvider !== "unknown")
		)
			return meeting;
		if (raw.isCancelled !== false || raw.showAs === "oof" || raw.showAs === "workingElsewhere") return special;
	}
	return "";
}

export function event(google: boolean, raw: Row): Remote {
	const id = text(raw.id);
	const version = text(google ? raw.etag : raw["@odata.etag"]);
	// Require one concrete HTTP entity tag, never a wildcard or a list.
	if (!id || !/^(?:W\/)?"[!#-~]+"$/.test(version)) invalid();
	const guests = rows(raw.attendees ?? []);
	const attendees = guests
		.map((guest) => {
			const email = google ? guest : row(guest.emailAddress ?? {});
			return google ? text(email.email) || text(email.displayName) : text(email.address) || text(email.name);
		})
		.filter(Boolean);
	let readonlyReason = reason(google, raw, guests);
	function clip(value: string, limit: number) {
		if (value.length <= limit) return value;
		readonlyReason ||= "This event is too long to edit. Some text is truncated.";
		return `${value.slice(0, limit - 1)}…`;
	}
	try {
		const { approximate, ...dates } = schedule(google, raw);
		if (approximate) readonlyReason ||= "Times are approximate. Edit in the original calendar.";
		const title = text(google ? raw.summary : raw.subject);
		const fields: Fields = {
			...dates,
			title: clip(title, 1024).trim() || "(Untitled)",
			location: clip(text(google ? raw.location : row(raw.location ?? {}).displayName), 2048),
			notes: clip(description(google, raw).notes, 32768),
			repeat: "none",
			until: "",
		};
		check(fields);
		return {
			id,
			version,
			fields,
			readonlyReason,
			attendees,
			link: link(google, google ? raw.htmlLink : raw.webLink),
		};
	} catch {
		return invalid();
	}
}

function when(google: boolean, next: Fields, value: string, switching: boolean) {
	if (!google) {
		const dateTime = next.allDay
			? `${value}T00:00:00`
			: localTime(value, next.zone).toInstant().toString().slice(0, -1);
		return { dateTime, timeZone: "UTC" };
	}
	// Google PATCH merges nested keys. Explicitly remove the other representation.
	if (next.allDay) return { date: value, ...(switching && { dateTime: null, timeZone: null }) };
	return {
		dateTime: localTime(value, next.zone).toString({ smallestUnit: "second", timeZoneName: "never" }),
		timeZone: next.zone,
		...(switching && { date: null }),
	};
}

// Replacing `location` in Graph also replaces the `locations` collection.
function outlookLocation(raw: Row, displayName: string) {
	const locations = rows(raw.locations ?? []);
	if (locations.length > 1) throw new CalendarError("Edit multiple locations in Outlook.");
	for (const place of [row(raw.location ?? {}), ...locations]) {
		if (
			place.locationUri ||
			place.locationEmailAddress ||
			place.address ||
			place.coordinates ||
			(place.locationType && place.locationType !== "default")
		)
			throw new CalendarError("Edit detailed locations in Outlook.");
	}
	return { displayName };
}

// Only replace edited fields. Don't round-trip categories, reminders, attachments,
// HTML, attendee data, etc. as part of unrelated edits.
export function changes(google: boolean, raw: Row, before: Fields | undefined, next: Fields) {
	const body: Row = {};
	if (before?.title !== next.title) body[google ? "summary" : "subject"] = next.title;
	if ((before?.location ?? "") !== next.location)
		body.location = google ? next.location : outlookLocation(raw, next.location);
	if ((before?.notes ?? "") !== next.notes) {
		if (before && description(google, raw).rich)
			throw new CalendarError("Edit formatted notes in the original calendar.");
		if (google)
			body.description = next.notes.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
		else body.body = { contentType: "text", content: next.notes };
	}
	const switching = !!before && before.allDay !== next.allDay;
	if (!google && (!before || switching)) body.isAllDay = next.allDay;
	// Graph requires both midnight endpoints to use the same zone.
	const zoneChanged = !next.allDay && before?.zone !== next.zone;
	const midnights = !google && next.allDay && (before?.start !== next.start || before?.end !== next.end);
	for (const key of ["start", "end"] as const) {
		if (zoneChanged || midnights || before?.[key] !== next[key]) body[key] = when(google, next, next[key], switching);
	}
	return body;
}
