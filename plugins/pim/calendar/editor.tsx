import { ArrowBackIcon, DeleteIcon, DownloadIcon, EditIcon } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useRef, useState } from "react";
import s from "./calendar.module.css";
import { label, when } from "./layout.ts";
import { add, CalendarError, check, clock, date, dayOf, type Fields, type Item, stamp, validDay } from "./model.ts";

const zones = Intl.supportedValuesOf("timeZone");
export function ZonePicker({
	value,
	change,
	label,
}: {
	value: string;
	change: (value: string) => void;
	label: string;
}) {
	return (
		<label className={s.zone}>
			{label}
			<select value={value} onChange={(e) => change(e.target.value)}>
				{[...new Set(["UTC", clock.Now.timeZoneId(), value, ...zones])].map((zone) => (
					<option value={zone} key={zone}>
						{zone.replaceAll("_", " ")}
					</option>
				))}
			</select>
		</label>
	);
}
export function Detail({
	item,
	zone,
	edit,
	remove,
	close,
	download,
	busy,
	cloud,
}: {
	item: Item;
	zone: string;
	edit?: (() => void) | undefined;
	remove?: (() => void) | undefined;
	download: () => void;
	close: () => void;
	busy: boolean;
	cloud: string;
}) {
	const [confirm, ask] = useState(false);
	const back = useRef<HTMLButtonElement>(null);
	useEffect(() => back.current?.focus(), []);
	const f = item.fields;
	const series = f.repeat !== "none";
	const link = URL.parse(item.link);
	return (
		<article
			className={s.panel}
			onKeyDown={(e) => {
				if (e.key === "Escape" && confirm) {
					e.preventDefault();
					e.stopPropagation();
					ask(false);
				}
			}}
		>
			<div className={s.actions}>
				<button ref={back} type="button" onClick={close} disabled={busy}>
					<ArrowBackIcon /> Calendar
				</button>
				<span className={s.spacer} />
				<button type="button" onClick={download} title="Export iCalendar" aria-label="Export appointment">
					<DownloadIcon />
				</button>
				{edit && remove && !item.readonlyReason && (
					<>
						<button type="button" onClick={edit} disabled={busy}>
							<EditIcon /> {series ? "Edit series" : "Edit"}
						</button>
						<button
							type="button"
							disabled={busy}
							onClick={() => ask(!confirm)}
							aria-label="Delete appointment"
							title="Delete"
						>
							<DeleteIcon />
						</button>
					</>
				)}
			</div>
			{confirm && (
				<div role="alert" className={s.confirm}>
					Delete {series ? "all occurrences of " : ""}“{f.title}”{cloud ? ` from ${cloud}` : ""}? This cannot be
					undone here.
					<div className={s.actions}>
						<button type="button" onClick={() => ask(false)} disabled={busy}>
							Cancel
						</button>
						<button type="button" className={s.danger} disabled={busy} onClick={remove}>
							{series ? "Delete series" : "Delete appointment"}
						</button>
					</div>
				</div>
			)}
			<h2 className={s.title}>{f.title}</h2>
			<div className={s.when}>
				{label(dayOf(item.start), { day: "numeric", month: "long", weekday: "long", year: "numeric" })}
				<br />
				{when(item)}
				{!f.allDay && ` · ${zone}`}
			</div>
			{series && (
				<p>
					Repeats {f.repeat} through {label(f.until, { year: "numeric", month: "short", day: "numeric" })}. Changes
					apply to the entire series{!f.allDay && zone !== f.zone ? ` (${f.zone})` : ""}.
				</p>
			)}
			{f.location && (
				<p>
					<small>Location</small>
					{f.location}
				</p>
			)}
			{!!item.attendees.length && (
				<p>
					<small>Guests</small>
					{item.attendees.join(", ")}
				</p>
			)}
			{f.notes && (
				<p className={s.notes}>
					<small>Notes</small>
					{f.notes}
				</p>
			)}
			{item.readonlyReason && <p className={s.hint}>{item.readonlyReason}</p>}
			{link?.protocol === "https:" && !link.username && !link.password && (
				<a target="_blank" rel="noreferrer" href={link.href}>
					Open in {cloud || "calendar"} ↗
				</a>
			)}
		</article>
	);
}
function moved(f: Fields, start: string) {
	try {
		if (f.allDay) return { ...f, start, end: add(start, date(f.start).until(f.end).days) };
		const duration = clock.PlainDateTime.from(f.start).until(f.end);
		return { ...f, start, end: stamp(clock.PlainDateTime.from(start).add(duration)) };
	} catch {
		return { ...f, start };
	}
}
export function Editor({
	initial,
	fields: f,
	set,
	editing,
	cloud,
	save,
	close,
	busy,
}: {
	initial: Fields;
	fields: Fields;
	set: (fields: Fields) => void;
	editing: boolean;
	cloud: string;
	save: (f: Fields) => void;
	close: () => void;
	busy: boolean;
}) {
	const [problem, fail] = useState("");
	const [confirm, ask] = useState(false);
	const title = useRef<HTMLInputElement>(null);
	useEffect(() => title.current?.focus(), []);
	function cancel() {
		if (JSON.stringify(f) === JSON.stringify(initial)) close();
		else ask(true);
	}
	function toggle() {
		const start = dayOf(f.start),
			end = dayOf(f.end);
		if (!validDay(start) || !validDay(end)) return fail("Choose the start and end dates first.");
		if (f.allDay) set({ ...f, allDay: false, start: `${start}T09:00`, end: `${add(end, -1)}T10:00` });
		else set({ ...f, allDay: true, start, end: f.end.endsWith("T00:00") && start !== end ? end : add(end, 1) });
	}
	const change = (key: "start" | "end", value: string) =>
		set(key === "start" ? moved(f, value) : { ...f, end: value });
	const time = (key: "start" | "end") => {
		const dateValue = dayOf(f[key]);
		const inclusive = f.allDay && key === "end";
		const label = key === "start" ? "Start" : "End";
		return (
			<div className={s.inputs}>
				<label>
					{inclusive ? "Last day" : label}
					<input
						type="date"
						name={`${key}Date`}
						required
						min="1000-01-01"
						max="9998-12-31"
						value={inclusive && validDay(dateValue) ? add(dateValue, -1) : dateValue}
						onChange={(e) => {
							const d = e.target.value;
							change(key, f.allDay ? (inclusive && d ? add(d, 1) : d) : d + f[key].slice(10));
						}}
					/>
				</label>
				{!f.allDay && (
					<label>
						{label} time
						<input
							type="time"
							name={`${key}Time`}
							required
							value={f[key].slice(11)}
							onChange={(e) => change(key, `${dateValue}T${e.target.value}`)}
						/>
					</label>
				)}
			</div>
		);
	};
	return (
		<form
			className={s.panel}
			autoComplete="off"
			onKeyDown={(e) => {
				if (e.nativeEvent.isComposing || busy) return;
				if (e.key === "Escape") {
					e.stopPropagation();
					e.preventDefault();
					if (confirm) ask(false);
					else cancel();
				}
				if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
					e.preventDefault();
					e.currentTarget.requestSubmit();
				}
			}}
			onSubmit={(e) => {
				e.preventDefault();
				if (busy) return;
				try {
					check(f);
					fail("");
					ask(false);
					save({ ...f, title: f.title.trim() });
				} catch (error) {
					fail(error instanceof CalendarError ? error.message : "Check the date and time.");
				}
			}}
		>
			<fieldset disabled={busy}>
				<div className={s.actions}>
					<strong>
						{editing ? (initial.repeat === "none" ? "Edit appointment" : "Edit series") : "New appointment"}
					</strong>
					<span className={s.spacer} />
					<button type="button" onClick={cancel}>
						Cancel
					</button>
					<button type="submit" className={s.primary} title="Save (Ctrl/⌘ Enter)">
						Save
					</button>
				</div>
				{confirm && (
					<div className={s.confirm} role="alert">
						Discard unsaved changes?
						<div className={s.actions}>
							<button type="button" onClick={() => ask(false)}>
								Keep editing
							</button>
							<button type="button" className={s.danger} onClick={close}>
								Discard
							</button>
						</div>
					</div>
				)}
				{problem && (
					<div className={s.danger} role="alert">
						{problem}
					</div>
				)}
				{cloud && <small>Saves directly to {cloud}. No invitations will be sent.</small>}
				{initial.repeat !== "none" && <small>Editing the entire series from its first occurrence.</small>}
				<label>
					Title
					<input
						required
						ref={title}
						name="title"
						maxLength={1024}
						value={f.title}
						placeholder="Appointment title"
						onChange={(e) => set({ ...f, title: e.target.value })}
					/>
				</label>
				<label className={s.check}>
					<input type="checkbox" name="allDay" checked={f.allDay} onChange={toggle} /> All day
				</label>
				{time("start")}
				{time("end")}
				{!f.allDay && <ZonePicker value={f.zone} change={(zone) => set({ ...f, zone })} label="Time zone" />}
				{!cloud && (
					<div className={s.inputs}>
						<label>
							Repeat
							<select
								name="repeat"
								value={f.repeat}
								onChange={(e) => {
									const repeat = e.target.value as Fields["repeat"];
									const until =
										repeat === "none"
											? ""
											: f.until ||
												(validDay(dayOf(f.start)) ? date(dayOf(f.start)).add({ years: 1 }).toString() : "");
									set({ ...f, repeat, until });
								}}
							>
								<option value="none">Does not repeat</option>
								<option value="daily">Daily</option>
								<option value="weekly">Weekly</option>
								<option value="monthly">Monthly</option>
								<option value="yearly">Yearly</option>
							</select>
						</label>
						{f.repeat !== "none" && (
							<label>
								Repeat through
								<input
									type="date"
									required
									value={f.until}
									min={dayOf(f.start)}
									onChange={(e) => set({ ...f, until: e.target.value })}
								/>
							</label>
						)}
					</div>
				)}
				<label>
					Location
					<input
						name="location"
						maxLength={2048}
						value={f.location}
						onChange={(e) => set({ ...f, location: e.target.value })}
					/>
				</label>
				<label>
					Notes
					<textarea
						name="notes"
						rows={4}
						maxLength={32768}
						value={f.notes}
						onChange={(e) => set({ ...f, notes: e.target.value })}
					/>
				</label>
			</fieldset>
		</form>
	);
}
