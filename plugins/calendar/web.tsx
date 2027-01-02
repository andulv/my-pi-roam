import { type Context, defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import {
	AddIcon,
	CalendarMonthIcon,
	ChevronLeftIcon,
	ChevronRightIcon,
	CloseIcon,
	KeyboardIcon,
	plugin,
	RefreshIcon,
	SearchIcon,
	SettingsIcon,
	type ThingViewProps,
	thingPage,
	useAction,
	usePageSlot,
} from "@earendil-works/pi-roam/v1/web";
import { usePaneShown } from "@earendil-works/pi-roam/v1/web/layout";
import { type KeyboardEvent, useEffect, useMemo, useRef, useState } from "react";
import s from "./calendar.module.css";
import { Calendar, maxFile, type Page, Planner } from "./contract.ts";
import { Detail, Editor } from "./editor.tsx";
import { heading, keyOf, label, navigate, rangeOf, type View, views, yearAround } from "./layout.ts";
import { Make } from "./make.tsx";
import { messages } from "./messages.ts";
import { add, blank, clock, date, dayOf, type Fields, type Item, localTime, stamp, validDay } from "./model.ts";
import { AccountSettings, Settings, Setup } from "./settings.tsx";
import { Agenda, type Display, Month, Timetable } from "./views.tsx";

export default defineFacet((_host, self) => {
	thingPage(self, Calendar, {
		title: messages.message("title"),
		icon: CalendarMonthIcon,
		make: { component: Make },
		settings: { component: AccountSettings, read: ["revision"] },
		views: [
			{
				id: Planner,
				title: messages.message("view"),
				area: "main",
				component: CalendarView,
				read: ["revision", "name"],
				keepMounted: true,
			},
		],
	});
	self.contribute(Translations, messages.translations);
});
export type Props = ThingViewProps<typeof Calendar, ["revision", "name"]>;
function CalendarView(props: Props) {
	const scope = JSON.stringify([props.workspace, props.thing]);
	return <Client key={scope} {...props} scope={scope} />;
}
type Change = (ctx: Context) => Promise<{ error: string; id: string; count: number }>;
// Keep navigation in this page, not in browser storage. Resolve the occurrence from the current list.
const calendar = plugin("catherder.calendar");
const daySlot = calendar.pageSlot<string>("day", { initial: "" });
const zoneSlot = calendar.pageSlot("zone", { initial: clock.Now.timeZoneId() });
const viewSlot = calendar.pageSlot<View>("view", { initial: "Month" });
const searchSlot = calendar.pageSlot<string | undefined>("search", { initial: undefined });
const occurrence = calendar.pageSlot<string>("occurrence", { initial: "" });
type Draft = { id: string; revision: string; initial: Fields; fields: Fields; saving?: boolean };
const draftSlot = calendar.pageSlot<Draft | undefined>("draft", { initial: undefined });
const shortcuts = [
	["T", "Today"],
	["← →", "Day"],
	["↑ ↓", "Week"],
	["PgUp / PgDn", "Previous / next"],
	["M W D A", "View"],
	["N", "New"],
	["/", "Search"],
	["⌘ / Ctrl Enter", "Save"],
	["Esc", "Back"],
	["?", "Help"],
];
function Client({ held, thing, scope }: Props & { scope: string }) {
	const { read, edit, manage } = held.can;
	const [zone, setZone] = usePageSlot(zoneSlot, scope);
	const shown = usePaneShown();
	const [tick, time] = useState(() => Date.now());
	useEffect(() => {
		if (!shown) return;
		time(Date.now());
		const interval = setInterval(() => time(Date.now()), 30000);
		return () => clearInterval(interval);
	}, [shown]);
	const now = stamp(clock.Instant.fromEpochMilliseconds(tick).toZonedDateTimeISO(zone));
	const today = dayOf(now);
	const [selectedDay, pick] = usePageSlot(daySlot, scope);
	const day = selectedDay || today;
	const [view, switchTo] = usePageSlot(viewSlot, scope);
	const [term, search] = usePageSlot(searchSlot, scope);
	const searching = term !== undefined;
	const query = term ?? "";
	const [result, show] = useState<{ page: Page; key: string }>();
	const page = result?.page;
	const account = `${scope}:${page?.source}`;
	const [selected, select] = usePageSlot(occurrence, account);
	const [copy, write] = usePageSlot(draftSlot, account);
	const draft = edit ? copy : undefined;
	const [settings, configure] = useState(false);
	const [help, toggle] = useState(false);
	const [error, fail] = useState("");
	const [message, note] = useState("");
	const [file, stage] = useState<File>();
	const input = useRef<HTMLInputElement>(null);
	const shell = useRef<HTMLElement>(null);
	const searchField = useRef<HTMLInputElement>(null);
	const { overlap } = useAction(held);
	const { run, pending: working } = useAction(held);
	const pending = working || !!draft?.saving;
	const revision = held.data.revision;
	const [retry, reload] = useState(0);
	const [loadError, unavailable] = useState("");
	const { from, to } = searching ? yearAround(day) : rangeOf(day, view);
	const key = JSON.stringify([from, to, zone, query]);
	const events = result?.key === key ? result.page.events : [];
	const item = selected ? events.find((event) => keyOf(event) === selected) : undefined;
	const days = useMemo(
		() => (searching ? [] : Array.from({ length: date(from).until(to).days }, (_, i) => add(from, i))),
		[searching, from, to],
	);
	// biome-ignore lint/correctness/useExhaustiveDependencies: Retry and writes from any page invalidate this window.
	useEffect(() => {
		if (!read) return;
		let live = true;
		const timer = setTimeout(
			() => {
				void overlap((ctx) => read.list({ from, to, zone, query }, ctx)).then((r) => {
					if (!live) return;
					unavailable(r.kind === "failed" ? r.error : "");
					if (r.kind === "done") show({ page: r.value, key });
				});
			},
			query ? 120 : 0,
		);
		return () => {
			live = false;
			clearTimeout(timer);
		};
	}, [read, from, to, zone, query, revision, retry, overlap, key]);
	useEffect(() => {
		if (
			searching &&
			!item &&
			!draft &&
			shown &&
			(document.activeElement === document.body || shell.current?.contains(document.activeElement))
		)
			searchField.current?.focus();
	}, [searching, item, draft, shown]);
	useEffect(() => {
		if (
			page &&
			!draft &&
			!file &&
			!settings &&
			!item &&
			document.activeElement === document.body &&
			shell.current?.offsetWidth
		)
			shell.current.focus({ preventScroll: true });
	}, [page, draft, file, settings, item]);
	if (!read) return <p>Read access is required.</p>;
	if (!page)
		return (
			<div className={s.shell}>
				{loadError ? (
					<div role="alert">
						{loadError}{" "}
						<button type="button" onClick={() => reload(retry + 1)}>
							Retry
						</button>
					</div>
				) : (
					<small>Loading calendar…</small>
				)}
			</div>
		);
	const { source, provider } = page;
	const cloud = provider === "google" ? "Google Calendar" : provider === "outlook" ? "Outlook" : "";
	const blocked = pending || !!draft || !!file;
	const outside = !!cloud && (from < page.from || to > page.to);
	const change = async (call: Change, done?: (id: string, count: number) => void) => {
		fail("");
		note("");
		const r = await run((ctx) => {
			// A remount gets a fresh useAction, but must not submit this draft twice.
			if (draft) write({ ...draft, saving: true });
			return call(ctx);
		});
		if (r.kind === "busy") return;
		if (draft && (r.kind === "failed" || r.value.error)) write(draft);
		if (r.kind === "failed") return fail(r.error);
		if (r.value.error) return fail(r.value.error);
		done?.(r.value.id, r.value.count);
	};
	function clear() {
		fail("");
		note("");
		toggle(false);
	}
	function close() {
		select("");
		configure(false);
		stage(undefined);
		clear();
		requestAnimationFrame(() => shell.current?.focus({ preventScroll: true }));
	}
	function go(next: string) {
		if (!validDay(next) || next < "1001-01-01" || next > "9998-12-31") return;
		clear();
		pick(next);
	}
	function viewAs(v: View) {
		search(undefined);
		switchTo(v);
		clear();
	}
	function move(step: number) {
		go(searching ? date(day).add({ years: step }).toString() : navigate(day, view, step));
	}
	function create(d: string, at?: string) {
		if (!edit || blocked) return;
		clear();
		const hour = d === today ? Number(now.slice(11, 13)) + 1 : 9;
		if (!at && hour >= 23) at = "09:00";
		const fields = blank(d, zone, at ?? `${String(hour).padStart(2, "0")}:00`);
		write({ fields, initial: fields, id: "", revision: "" });
	}
	function open(event: Item) {
		clear();
		select(keyOf(event));
	}
	function startEdit() {
		if (!edit || !item || item.readonlyReason || blocked) return;
		clear();
		write({ id: item.id, revision: item.revision, initial: item.fields, fields: item.fields });
	}
	async function download(id: string) {
		const result = await overlap((ctx) => read!.exportEvents({ id }, ctx));
		if (result.kind === "failed") return fail(result.error);
		if (result.value.error) return fail(result.value.error);
		const link = document.createElement("a");
		link.download = id ? "appointment.ics" : "calendar.ics";
		link.href = URL.createObjectURL(new Blob([result.value.content], { type: "text/calendar;charset=utf-8" }));
		link.click();
		setTimeout(() => URL.revokeObjectURL(link.href), 30000);
	}
	function keys(e: KeyboardEvent) {
		if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || pending || e.nativeEvent.isComposing || draft)
			return;
		const k = e.key;
		if (k === "Escape") {
			if (help) toggle(false);
			else if (file) stage(undefined);
			else if (item || settings) close();
			else if (searching) search(undefined);
			else return;
		} else if (
			e.target instanceof HTMLSelectElement ||
			e.target instanceof HTMLTextAreaElement ||
			e.target instanceof HTMLInputElement
		) {
			if (e.target === searchField.current && e.key === "ArrowDown")
				shell.current?.querySelector<HTMLButtonElement>("[data-row]")?.focus();
			else if (e.target === searchField.current && e.key === "Enter" && events[0]) open(events[0]);
			else return;
		} else if (file || settings) return;
		else if (
			(k === "ArrowDown" || k === "ArrowUp") &&
			e.target instanceof HTMLButtonElement &&
			e.target.hasAttribute("data-row")
		) {
			const rows = Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>("[data-row]"));
			const next = rows.indexOf(e.target) + (k === "ArrowDown" ? 1 : -1);
			if (next < 0 && searching) searchField.current?.focus();
			else rows[next]?.focus();
		} else if (item) {
			if (k === "e") startEdit();
			else return;
		} else if (k === "/") {
			if (!searching) search("");
			searchField.current?.select();
		} else if (k === "?") toggle(!help);
		else if (k === "n") create(day);
		else if (k === "t") go(today);
		else if (k === "PageDown" || k === "PageUp") move(k === "PageDown" ? 1 : -1);
		else if (["ArrowLeft", "ArrowRight", "ArrowDown", "ArrowUp"].includes(k)) {
			const step = k === "ArrowLeft" ? -1 : k === "ArrowRight" ? 1 : k === "ArrowUp" ? -7 : 7;
			go(add(day, step));
			if (view === "Month" && !searching)
				requestAnimationFrame(() =>
					shell.current
						?.querySelector<HTMLButtonElement>('[data-day][aria-pressed="true"]')
						?.focus({ preventScroll: true }),
				);
		} else if (
			k === "Enter" &&
			(e.target === shell.current || (e.target instanceof HTMLButtonElement && e.target.hasAttribute("data-day")))
		)
			viewAs("Day");
		else {
			const v = views.find((v) => v[0]?.toLowerCase() === k);
			if (!v) return;
			viewAs(v);
		}
		e.preventDefault();
		e.stopPropagation();
	}
	const display: Display = {
		day,
		today,
		days,
		items: events,
		pick: go,
		showDay: (d) => {
			go(d);
			viewAs("Day");
		},
		open,
		create: edit ? create : undefined,
	};
	const syncRange = { ...yearAround(day), zone };
	const notice = error || loadError || (pending ? "Working…" : message);
	const showPlanner = !item && !draft && !settings && !file;
	const upload = () => input.current?.click();
	if (page.setup)
		return (
			<Setup
				label={held.data.name}
				key={source}
				{...{ held, thing, page, clear }}
				busy={pending}
				problem={error || loadError}
				local={() => manage && change((ctx) => manage.chooseLocal({ source }, ctx))}
				finish={(attempt) =>
					manage && change((ctx) => manage.finishSignIn({ source, attempt, ...syncRange }, ctx), close)
				}
			/>
		);

	return (
		<section ref={shell} tabIndex={-1} className={s.shell} aria-label="Calendar" onKeyDown={keys}>
			<input
				ref={input}
				type="file"
				hidden
				accept=".ics,text/calendar"
				onChange={(e) => {
					const chosen = e.target.files?.[0];
					e.target.value = "";
					clear();
					if (chosen && chosen.size > maxFile) fail("Choose an iCalendar file up to 2 MiB.");
					else stage(chosen);
				}}
			/>
			{showPlanner && (
				<>
					<header className={s.bar}>
						<div className={s.source} title={page.email || "Stored on this Pi"}>
							<strong>{held.data.name || "Calendar"}</strong>
							<small>
								{cloud || "Local"} · {zone.replaceAll("_", " ")}
							</small>
						</div>
						{cloud && manage && (
							<button
								type="button"
								aria-label="Sync calendar"
								title={`Sync 12 months around selected date · Last synced ${new Date(page.synced).toLocaleString()}`}
								disabled={blocked}
								onClick={() =>
									change(
										(ctx) => manage.refresh({ source, ...syncRange }, ctx),
										(_, n) => note(`Synced ${n} appointments`),
									)
								}
							>
								<RefreshIcon />
							</button>
						)}
						<span className={s.spacer} />
						<div className={s.switches}>
							{views.map((v) => (
								<button type="button" key={v} aria-pressed={!searching && view === v} onClick={() => viewAs(v)}>
									{v}
								</button>
							))}
						</div>
						<select
							className={s.compact}
							aria-label="Calendar view"
							value={view}
							onChange={(e) => viewAs(e.target.value as View)}
						>
							{views.map((v) => (
								<option key={v}>{v}</option>
							))}
						</select>
						<button
							type="button"
							aria-pressed={searching}
							title="Search (/)"
							aria-label="Search appointments"
							onClick={() => search(searching ? undefined : "")}
						>
							<SearchIcon />
						</button>
						{edit && (
							<button
								className={s.primary}
								type="button"
								disabled={blocked}
								title="New appointment (N)"
								aria-label="New appointment"
								onClick={() => create(day)}
							>
								<AddIcon />
								<span>New</span>
							</button>
						)}
						<button
							type="button"
							className={s.helpButton}
							aria-pressed={help}
							title="Keyboard shortcuts (?)"
							aria-label="Keyboard shortcuts"
							onClick={() => toggle(!help)}
						>
							<KeyboardIcon />
						</button>
						<button
							type="button"
							disabled={blocked}
							aria-label="Calendar settings"
							title="Calendar settings"
							onClick={() => {
								clear();
								configure(true);
							}}
						>
							<SettingsIcon />
						</button>
					</header>
					<div className={s.navigation}>
						<button type="button" title="Today (T)" onClick={() => go(today)}>
							Today
						</button>
						<button type="button" aria-label="Previous period" onClick={() => move(-1)}>
							<ChevronLeftIcon />
						</button>
						<button type="button" aria-label="Next period" onClick={() => move(1)}>
							<ChevronRightIcon />
						</button>
						<h2>
							{searching
								? `${label(from, { month: "short", year: "numeric" })} – ${label(add(to, -1), { month: "short", year: "numeric" })}`
								: heading(day, view)}
						</h2>
						<span className={s.spacer} />
						<input
							type="date"
							aria-label="Go to date"
							value={day}
							min="1001-01-01"
							max="9998-12-31"
							onChange={(e) => go(e.target.value)}
						/>
					</div>
					{searching && (
						<div className={s.search}>
							<SearchIcon />
							<input
								type="search"
								placeholder="Search appointments, locations, guests and notes"
								aria-label="Search calendar"
								ref={searchField}
								maxLength={256}
								value={query}
								onChange={(e) => search(e.target.value)}
							/>
							<button type="button" aria-label="Close search" onClick={() => search(undefined)}>
								<CloseIcon />
							</button>
						</div>
					)}
					{help && (
						<div className={s.shortcuts}>
							{shortcuts.map(([k, text]) => (
								<span key={k}>
									<kbd>{k}</kbd> {text}
								</span>
							))}
						</div>
					)}
					{outside && (
						<div className={s.notice}>
							Some dates are outside the saved period.{" "}
							{manage ? "Sync to load this period." : "Ask an admin to sync this period."}
						</div>
					)}
					{page.truncated && (
						<div role="alert" className={s.notice}>
							Only part of this period is shown. Narrow your search or view a shorter period.
						</div>
					)}
				</>
			)}
			{notice && (
				<div role={error || loadError ? "alert" : "status"} className={s.notice}>
					{notice}
					{loadError ? (
						<button type="button" onClick={() => reload(retry + 1)}>
							Retry
						</button>
					) : (
						!pending && (
							<button type="button" aria-label="Dismiss" onClick={clear}>
								<CloseIcon />
							</button>
						)
					)}
				</div>
			)}
			{file && edit ? (
				<div className={s.confirm}>
					Import {file.name} into this local calendar? Events are added, not merged. No invitations will be sent.
					Unsupported scheduling details and reminders are not imported.
					<div className={s.actions}>
						<button type="button" disabled={pending} onClick={() => stage(undefined)}>
							Cancel
						</button>
						<button
							type="button"
							disabled={pending}
							onClick={() =>
								change(
									async (ctx) => edit.importEvents({ source, zone, content: await file.text() }, ctx),
									(_, n) => {
										close();
										note(`Imported ${n} appointments`);
									},
								)
							}
						>
							Import appointments
						</button>
					</div>
				</div>
			) : settings ? (
				<Settings
					key={source}
					{...{ held, thing, page, upload, zone, setZone, close }}
					busy={pending}
					download={() => download("")}
					disconnect={() => manage && change((ctx) => manage.disconnect({ source }, ctx), close)}
					finish={(attempt) =>
						manage && change((ctx) => manage.finishSignIn({ source, attempt, ...syncRange }, ctx), close)
					}
				/>
			) : draft && edit ? (
				<Editor
					initial={draft.initial}
					fields={draft.fields}
					set={(fields) => write({ ...draft, fields })}
					editing={!!draft.id}
					close={() => {
						clear();
						write(undefined);
					}}
					busy={pending}
					cloud={cloud}
					save={(fields) =>
						change(
							(ctx) => edit.save({ source, id: draft.id, revision: draft.revision, fields }, ctx),
							() => {
								write(undefined);
								close();
								search(undefined);
								go(
									fields.allDay
										? fields.start
										: dayOf(stamp(localTime(fields.start, fields.zone).withTimeZone(zone))),
								);
							},
						)
					}
				/>
			) : item ? (
				<Detail
					key={`${keyOf(item)}:${item.revision}`}
					{...{ item, zone, close, cloud }}
					download={() => download(item.id)}
					busy={pending}
					edit={edit ? startEdit : undefined}
					remove={
						edit
							? () => change((ctx) => edit.remove({ source, id: item.id, revision: item.revision }, ctx), close)
							: undefined
					}
				/>
			) : searching || view === "Agenda" ? (
				<Agenda {...display} day={from} />
			) : view === "Month" ? (
				<Month {...display} />
			) : (
				<Timetable {...display} now={now} key={view} scope={scope} />
			)}
			{showPlanner && !page.total && !cloud && (
				<footer className={s.footer}>
					<small>Local calendar</small>
					<span className={s.spacer} />
					{edit && (
						<button type="button" onClick={upload}>
							Import .ics
						</button>
					)}
					{manage && (
						<button type="button" onClick={() => configure(true)}>
							Connect account
						</button>
					)}
				</footer>
			)}
		</section>
	);
}
