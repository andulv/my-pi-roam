import { AddIcon, plugin, slotOf, useHost } from "@earendil-works/pi-roam/v1/web";
import { useLayoutEffect, useRef } from "react";
import s from "./calendar.module.css";
import { keyOf, label, lanes, minutes, when } from "./layout.ts";
import { dayOf, type Item, inDay } from "./model.ts";
export type Display = {
	day: string;
	today: string;
	days: string[];
	items: Item[];
	pick: (day: string) => void;
	showDay: (day: string) => void;
	open: (item: Item) => void;
	create: ((day: string, time?: string) => void) | undefined;
};
function Weekday({ day }: { day: string }) {
	return <>{label(day, { weekday: "short" })}</>;
}
function DayList({ items, day, open }: { items: Item[]; day: string; open: (item: Item) => void }) {
	return (
		<div className={s.list}>
			{items.map((item) => (
				<button key={keyOf(item)} data-row="" type="button" onClick={() => open(item)}>
					<span className={s.marker} data-all={item.fields.allDay} />
					<span>
						<small>
							{dayOf(item.start) < day ? `Since ${label(dayOf(item.start))} · ` : ""}
							{when(item)}
						</small>
						<strong>{item.fields.title}</strong>
						{item.fields.location && <small>{item.fields.location}</small>}
					</span>
				</button>
			))}
			{!items.length && <p className={s.empty}>No appointments</p>}
		</div>
	);
}
export function Month({ day, today, days, items, pick, showDay, open, create }: Display) {
	const selected = items.filter((item) => inDay(item, day));
	return (
		<div className={s.month}>
			<div
				className={s.grid}
				style={{ gridTemplateRows: `26px repeat(${days.length / 7}, minmax(var(--min-day, 62px), 1fr))` }}
			>
				{days.slice(0, 7).map((d) => (
					<div className={s.weekday} key={`header${d}`}>
						<Weekday day={d} />
					</div>
				))}
				{days.map((d) => {
					const entries = items.filter((item) => inDay(item, d));
					return (
						<div
							className={s.cell}
							key={d}
							data-selected={d === day}
							data-outside={d.slice(0, 7) !== day.slice(0, 7)}
						>
							<button
								type="button"
								className={s.pick}
								data-day={d}
								aria-label={`${label(d)} · ${entries.length} appointments`}
								aria-pressed={d === day}
								aria-current={d === today ? "date" : undefined}
								tabIndex={d === day ? 0 : -1}
								onClick={() => pick(d)}
								onDoubleClick={() => showDay(d)}
							>
								<span>{Number(d.slice(8))}</span>
								{entries.length > 1 && <span className={s.counter}>{entries.length}</span>}
								{!!entries.length && <span className={s.dots}>{"•".repeat(Math.min(3, entries.length))}</span>}
							</button>
							<div className={s.chips}>
								{entries.slice(0, 3).map((item) => (
									<button
										className={s.chip}
										type="button"
										key={keyOf(item)}
										data-all={item.fields.allDay}
										title={`${when(item)} · ${item.fields.title}`}
										onClick={() => {
											pick(d);
											open(item);
										}}
									>
										{!item.fields.allDay && <b>{dayOf(item.start) < d ? "↳" : item.start.slice(11)}</b>}{" "}
										{item.fields.title}
									</button>
								))}
								{entries.length > 3 && (
									<button className={s.more} type="button" onClick={() => showDay(d)}>
										+{entries.length - 3} more
									</button>
								)}
							</div>
						</div>
					);
				})}
			</div>
			<aside className={s.side}>
				<div className={s.actions}>
					<button type="button" className={s.dateTitle} onClick={() => showDay(day)}>
						{label(day, { weekday: "long", day: "numeric", month: "short" })}
					</button>
					<span className={s.spacer} />
					{create && (
						<button type="button" aria-label="Add on selected date" onClick={() => create(day)}>
							<AddIcon />
						</button>
					)}
				</div>
				<DayList items={selected} day={day} open={open} />
			</aside>
		</div>
	);
}
export function Agenda({ day, items, open, showDay, today }: Display) {
	const days = new Map<string, Item[]>();
	for (const event of items) {
		const key = dayOf(event.start) < day ? day : dayOf(event.start);
		if (!days.has(key)) days.set(key, []);
		days.get(key)?.push(event);
	}
	return (
		<div className={s.agenda}>
			{!items.length && <p className={s.empty}>No appointments in this period</p>}
			{Array.from(days, ([d, events]) => (
				<div key={d} className={s.group}>
					<button
						className={s.dateTitle}
						type="button"
						aria-current={today === d ? "date" : undefined}
						onClick={() => showDay(d)}
					>
						{label(d, { weekday: "short", day: "numeric", month: "short", year: "numeric" })}
					</button>
					<DayList items={events} day={d} open={open} />
				</div>
			))}
		</div>
	);
}
const hours = Array.from({ length: 24 }, (_, i) => `${String(i).padStart(2, "0")}:00`);
const timeScroll = plugin("catherder.calendar").pageSlot("time-scroll", { initial: 7 * 54 });
export function Timetable({
	day,
	today,
	days,
	items,
	showDay,
	open,
	create,
	now,
	scope,
}: Display & { now: string; scope: string }) {
	const position = slotOf(useHost(), timeScroll, scope);
	const scroller = useRef<HTMLDivElement>(null);
	useLayoutEffect(() => {
		if (scroller.current) scroller.current.scrollTop = position.read();
	}, [position]);
	useLayoutEffect(() => {
		const box = scroller.current;
		if (box && days.length === 7) {
			const index = days.indexOf(day);
			const width = (box.scrollWidth - 50) / 7;
			const start = 50 + width * index;
			if (start < box.scrollLeft || start + width > box.scrollLeft + box.clientWidth)
				box.scrollLeft = start - (box.clientWidth - width) / 2;
		}
	}, [day, days]);
	const columns = { gridTemplateColumns: `50px repeat(${days.length}, minmax(${days.length > 1 ? 84 : 100}px, 1fr))` };
	const byDay = days.map((d) => ({ d, events: items.filter((item) => inDay(item, d)) }));
	const allDay = items.some((i) => i.fields.allDay);
	return (
		<div className={s.timetable} ref={scroller} onScroll={(e) => position.set(e.currentTarget.scrollTop)}>
			<div className={s.table} style={columns}>
				<div className={s.timehead} style={columns}>
					<small>{allDay ? "All day" : ""}</small>
					{byDay.map(({ d, events }) => (
						<div key={d} data-selected={d === day}>
							<button
								type="button"
								className={s.dayHead}
								aria-current={d === today ? "date" : undefined}
								onClick={() => showDay(d)}
							>
								<Weekday day={d} /> {Number(d.slice(8))}
							</button>
							{events
								.filter((e) => e.fields.allDay)
								.map((item) => (
									<button
										type="button"
										key={keyOf(item)}
										className={s.chip}
										data-all="true"
										onClick={() => open(item)}
									>
										{item.fields.title}
									</button>
								))}
						</div>
					))}
				</div>
				<div className={s.hrs}>
					{hours.map((h) => (
						<small key={h}>{h}</small>
					))}
				</div>
				{byDay.map(({ d, events }) => (
					<div key={d} className={s.column} data-selected={day === d}>
						{hours.map((h) => (
							<button
								key={h}
								className={s.slot}
								type="button"
								tabIndex={-1}
								disabled={!create}
								aria-label={`New appointment ${d} ${h}`}
								onClick={() => create?.(d, h)}
							/>
						))}
						{lanes(events, d).map(({ event, start, end, column, width }) => (
							<button
								key={keyOf(event)}
								type="button"
								title={`${when(event)} · ${event.fields.title}`}
								className={s.block}
								onClick={() => open(event)}
								style={{
									top: start * 0.9,
									height: Math.min(end - start, 1440 - start) * 0.9,
									left: `${(column / width) * 100}%`,
									width: `${100 / width}%`,
								}}
							>
								<strong>{event.fields.title}</strong>
								{end - start >= 40 && <small>{when(event)}</small>}
								{end - start >= 60 && event.fields.location && <small>{event.fields.location}</small>}
							</button>
						))}
						{d === today && <span className={s.now} style={{ top: minutes(now) * 0.9 }} />}
					</div>
				))}
			</div>
		</div>
	);
}
