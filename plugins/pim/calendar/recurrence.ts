import type { Temporal } from "@js-temporal/polyfill";
import type { Window } from "./contract.ts";
import {
	add,
	CalendarError,
	date,
	dayOf,
	type Fields,
	localTime,
	stamp,
	clock as timeApi,
	validDay,
	validZone,
} from "./model.ts";

export function validateWindow({ from, to, zone }: Window) {
	if (!validZone(zone) || !validDay(from) || !validDay(to) || to <= from || date(from).until(to).days > 370)
		throw new CalendarError("Choose a valid period of up to 370 days and a time zone.");
}
// Always step from the original date. A 31st skips February, not a permanent shift to the 28th.
function occurrenceDate(start: Temporal.PlainDate, repeat: Fields["repeat"], n: number) {
	if (!n) return start;
	switch (repeat) {
		case "daily":
			return start.add({ days: n });
		case "weekly":
			return start.add({ weeks: n });
		case "monthly":
			return start.add({ months: n });
		case "yearly":
			return start.add({ years: n });
		default:
			return start;
	}
}
function skipTo(start: Temporal.PlainDate, lower: Temporal.PlainDate, repeat: Fields["repeat"]) {
	switch (repeat) {
		case "daily":
			return start.until(lower).days;
		case "weekly":
			return Math.floor(start.until(lower).days / 7);
		case "monthly":
			return (lower.year - start.year) * 12 + lower.month - start.month;
		case "yearly":
			return lower.year - start.year;
		default:
			return 0;
	}
}
function* scheduled(f: Fields, lower: string, upper: string) {
	const first = date(dayOf(f.start));
	const clock = f.allDay ? null : timeApi.PlainTime.from(f.start.slice(11));
	for (let i = Math.max(0, skipTo(first, date(lower), f.repeat)); ; i++) {
		const d = occurrenceDate(first, f.repeat, i);
		if (d.year > 9999 || d.toString() > upper) return;
		if ((f.repeat !== "monthly" && f.repeat !== "yearly") || d.day === first.day) {
			const local = clock ? d.toPlainDateTime(clock) : null;
			const time = local?.toZonedDateTime(f.zone);
			// RFC 5545: nonexistent wall times do not count as occurrences.
			if (!time || time.toPlainDateTime().equals(local!)) yield { day: d.toString(), time };
		}
		if (f.repeat === "none") return;
	}
}
export function lastDay(fields: Fields, count: number) {
	if (!Number.isInteger(count) || count < 1 || count > 10000)
		throw new CalendarError("Use a repeat count from 1 to 10,000.");
	const start = dayOf(fields.start);
	for (const occurrence of scheduled(
		fields,
		start,
		date(start).year > 9899 ? "9999-12-31" : date(start).add({ years: 100 }).toString(),
	))
		if (--count === 0) return occurrence.day;
	throw new CalendarError("This series exceeds the supported 100 years.");
}
export function* occurrences(f: Fields, range: Window) {
	const { from, to, zone } = range;
	const span = date(dayOf(f.start)).until(dayOf(f.end)).days;
	const duration = f.allDay
		? 0
		: localTime(f.end, f.zone).epochMilliseconds - localTime(f.start, f.zone).epochMilliseconds;
	const lower = f.repeat === "none" ? dayOf(f.start) : add(from, -span - 2);
	const margin = add(to, 2);
	const upper = f.until && f.until < margin ? f.until : margin;
	for (const { day, time } of scheduled(f, lower, upper)) {
		if (time) {
			const start = stamp(time.withTimeZone(zone));
			const end = stamp(time.add({ milliseconds: duration }).withTimeZone(zone));
			if (start < to && end > `${from}T00:00`) yield { start, end };
		} else {
			const end = add(day, span);
			if (day < to && end > from) yield { start: day, end };
		}
	}
}
