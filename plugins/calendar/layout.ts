import { add, date, dayOf, type Item } from "./model.ts";
export const views = ["Month", "Week", "Day", "Agenda"] as const;
export type View = (typeof views)[number];
export const monday = (day: string) => add(day, 1 - date(day).dayOfWeek);
export function rangeOf(day: string, view: View) {
	if (view === "Month") {
		const start = date(day).with({ day: 1 });
		const from = monday(start.toString());
		const last = start.add({ months: 1 }).subtract({ days: 1 });
		return { from, to: add(monday(last.toString()), 7) };
	}
	const from = view === "Week" ? monday(day) : day;
	return { from, to: add(from, view === "Week" ? 7 : view === "Day" ? 1 : 31) };
}
export function yearAround(day: string) {
	const start = date(day).with({ day: 1 }).subtract({ months: 6 });
	return { from: start.toString(), to: start.add({ years: 1 }).toString() };
}
export function navigate(day: string, view: View, step: number) {
	if (view === "Month") return date(day).add({ months: step }).toString();
	return add(day, (view === "Week" ? 7 : view === "Day" ? 1 : 31) * step);
}
export const label = (
	day: string,
	opts: Intl.DateTimeFormatOptions = { weekday: "short", month: "short", day: "numeric" },
) => date(day).toLocaleString("en-GB", opts);
export function heading(day: string, view: View) {
	if (view === "Month") return label(day, { month: "long", year: "numeric" });
	if (view === "Day") return label(day, { weekday: "short", day: "numeric", month: "short", year: "numeric" });
	const { from, to } = rangeOf(day, view);
	const last = add(to, -1);
	return `${label(from, { day: "numeric", ...(from.slice(0, 7) !== last.slice(0, 7) && { month: "short" }) })} – ${label(last, { month: "short", day: "numeric", year: "numeric" })}`;
}
export function when(item: Item) {
	const { start, end } = item;
	if (item.fields.allDay)
		return add(start, 1) === end
			? "All day"
			: `All day · through ${label(add(end, -1), { month: "short", day: "numeric" })}`;
	return `${start.slice(11)} – ${dayOf(start) === dayOf(end) ? "" : `${label(dayOf(end), { month: "short", day: "numeric" })} `}${end.slice(11)}`;
}
export const keyOf = (item: Item) => `${item.id}:${item.start}`;
export const minutes = (timestamp: string) => Number(timestamp.slice(11, 13)) * 60 + Number(timestamp.slice(14, 16));
// Interval partitioning. Use one column per simultaneous appointment, resetting after every gap.
export function lanes(items: Item[], day: string) {
	type Slot = { event: Item; start: number; end: number; column: number; width: number };
	const slots: Slot[] = [];
	let occupied: number[] = [];
	let cluster: Slot[] = [];
	function finish() {
		for (const slot of cluster) slot.width = occupied.length;
		occupied = [];
		cluster = [];
	}
	for (const event of items) {
		if (event.fields.allDay) continue;
		const start = dayOf(event.start) < day ? 0 : minutes(event.start);
		const end = Math.max(start + 20, dayOf(event.end) > day ? 1440 : minutes(event.end));
		if (occupied.every((v) => v <= start)) finish();
		const index = occupied.findIndex((v) => v <= start);
		const column = index < 0 ? occupied.length : index;
		occupied[column] = end;
		const slot = { event, start, end, column, width: 1 };
		slots.push(slot);
		cluster.push(slot);
	}
	finish();
	return slots;
}
