import { arr, bool, checkValue, obj, oneOf, type Static, str } from "@earendil-works/pi-roam/v1";
import { Temporal } from "@js-temporal/polyfill";

export const clock: typeof Temporal = (globalThis as unknown as { Temporal?: typeof Temporal }).Temporal ?? Temporal;
export class CalendarError extends Error {}
export const Fields = obj({
	title: str({ max: 1024 }),
	location: str({ max: 2048 }),
	notes: str({ max: 32768 }),
	start: str({ max: 16 }),
	end: str({ max: 16 }),
	zone: str({ max: 100 }),
	allDay: bool(),
	repeat: oneOf("none", "daily", "weekly", "monthly", "yearly"),
	until: str({ max: 10 }),
});
export type Fields = Static<typeof Fields>;
export const Key = { id: str({ max: 64 }), revision: str({ max: 64 }) };
export const Item = obj({
	...Key,
	fields: Fields,
	start: str(),
	end: str(),
	readonlyReason: str(),
	link: str(),
	attendees: arr(str()),
});
export type Item = Static<typeof Item>;
export const date = clock.PlainDate.from;
export const stamp = (dt: Temporal.PlainDateTime | Temporal.ZonedDateTime) =>
	dt.toString({ smallestUnit: "minute", calendarName: "never" }).slice(0, 16);
export const dayOf = (timestamp: string) => timestamp.slice(0, 10);
export const add = (day: string, days: number) => date(day).add({ days }).toString();
export function validDay(day: string) {
	try {
		return /^[1-9]\d{3}-\d\d-\d\d$/.test(day) && date(day).toString() === day;
	} catch {
		return false;
	}
}
export function validZone(zone: string) {
	try {
		if (!zone || zone.length > 100 || /^[+-]/.test(zone)) return false;
		new Intl.DateTimeFormat("en", { timeZone: zone });
		return true;
	} catch {
		return false;
	}
}
export function localTime(value: string, zone: string) {
	const dt = clock.PlainDateTime.from(value);
	const time = dt.toZonedDateTime(zone);
	if (!time.toPlainDateTime().equals(dt))
		throw new CalendarError("This time does not exist because the clocks change. Choose another time.");
	return time;
}
export function check(fields: Fields) {
	if (checkValue(Fields, fields)) throw new CalendarError("Check the appointment fields and their lengths.");
	const { title, allDay, start, end, zone, repeat, until } = fields;
	if (!title.trim()) throw new CalendarError("Give this appointment a title.");
	if (!validZone(zone)) throw new CalendarError("Choose a valid time zone such as Europe/Copenhagen.");
	for (const value of [start, end]) {
		if (!validDay(dayOf(value)) || !(allDay ? value.length === 10 : /^.{10}T(?:[01]\d|2[0-3]):[0-5]\d$/.test(value)))
			throw new CalendarError("Enter a valid start and end.");
		if (!allDay) localTime(value, zone);
	}
	if (end <= start) throw new CalendarError("The end must be after the start.");
	if (repeat === "none" ? !!until : !validDay(until) || until < dayOf(start))
		throw new CalendarError("Choose a repeat end date on or after the start.");
	if (date(dayOf(start)).until(until || dayOf(end)).days > 36525)
		throw new CalendarError("Limit appointments and series to 100 years.");
	if (repeat !== "none" && date(dayOf(start)).until(dayOf(end)).days > 31)
		throw new CalendarError("Recurring appointments can last at most 31 days.");
}
export function fold(value: string) {
	return value.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();
}
export function inDay(item: Item, day: string) {
	return dayOf(item.start) <= day && (item.end.length === 10 ? item.end > day : item.end > `${day}T00:00`);
}
export function blank(day: string, zone: string, time = "09:00"): Fields {
	const start = `${day}T${time}`;
	return {
		title: "",
		location: "",
		notes: "",
		allDay: false,
		start,
		end: stamp(clock.PlainDateTime.from(start).add({ minutes: 60 })),
		zone,
		repeat: "none",
		until: "",
	};
}
