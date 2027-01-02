import { ArrowBackIcon, RefreshIcon, SettingsIcon } from "@earendil-works/pi-roam/v1/web";
import { Fragment, useEffect, useState } from "react";
import s from "./cloud.module.css";
import type { ExtraRequest } from "./contract.ts";
import { bytes, type Item } from "./library.tsx";

const titles = {
	photos: "Photos",
	drive: "Drive",
	notes: "Notes",
	reminders: "Reminders",
	calendar: "Calendar",
	account: "Account",
	trash: "Recently Deleted",
	storage: "Storage",
	invites: "Apple Invites",
	devices: "Devices",
	find: "Find My · last locations",
	family: "Family Sharing",
	aliases: "Hide My Email",
};
type AccountPage = "account" | "devices" | "find" | "family" | "aliases";
export type Page = Exclude<keyof typeof titles, AccountPage>;
const accounts: AccountPage[] = ["account", "devices", "find", "family", "aliases"];
const basic: Page[] = ["photos", "drive"];
const tabs: Page[] = [...basic, "notes", "reminders", "calendar"];
const groups: Partial<Record<Page, Page[]>> = {
	drive: ["drive", "trash", "storage"],
	calendar: ["calendar", "invites"],
};
export function Navigation({
	page,
	change,
	services,
	settings,
}: {
	page: Page;
	change: (page: Page) => void;
	services: boolean;
	settings: () => void;
}) {
	const section = tabs.find((t) => groups[t]?.includes(page)) ?? page;
	const links = services && groups[section];
	return (
		<>
			<header>
				<strong>iCloud</strong>
				<div className={s.tabs}>
					{(services ? tabs : basic).map((t) => (
						<button key={t} type="button" aria-pressed={section === t} onClick={() => change(t)}>
							{titles[t]}
						</button>
					))}
				</div>
				<span className={s.space} />
				<button type="button" aria-label="Settings" title="Settings" onClick={settings}>
					<SettingsIcon />
				</button>
			</header>
			{links && (
				<nav className={s.links} aria-label={titles[section]}>
					{links.map((p) => (
						<button type="button" key={p} aria-pressed={p === page} onClick={() => change(p)}>
							{p === "drive" ? "Files" : p === "calendar" ? "Agenda" : titles[p]}
						</button>
					))}
				</nav>
			)}
		</>
	);
}
export function Settings({
	ask,
	disconnect,
	close,
}: {
	ask: Extra | undefined;
	disconnect: () => void;
	close: () => void;
}) {
	const [page, change] = useState<AccountPage>("account");
	return (
		<>
			<header>
				<button type="button" aria-label="Back to iCloud" title="Back to iCloud" onClick={close}>
					<ArrowBackIcon />
				</button>
				<strong>iCloud settings</strong>
				<span className={s.space} />
				<button type="button" onClick={close}>
					Done
				</button>
			</header>
			{ask && (
				<nav className={s.links} aria-label="Account settings">
					{accounts.map((p) => (
						<button key={p} type="button" aria-pressed={page === p} onClick={() => change(p)}>
							{titles[p]}
						</button>
					))}
				</nav>
			)}
			{!ask || page === "account" ? (
				<Session disconnect={disconnect} />
			) : (
				<Overview key={page} ask={ask} page={page} />
			)}
		</>
	);
}
function Session({ disconnect }: { disconnect: () => void }) {
	const [confirm, set] = useState(false);
	return (
		<div className={s.scroll}>
			<section className={s.content}>
				<h2>Apple Account</h2>
				<p>
					Connected · Read-only access through this Pi server. Disconnecting removes the saved session here for
					everyone using this iCloud tab.
				</p>
				{confirm ? (
					<div className={s.tools}>
						<button type="button" onClick={() => set(false)}>
							Cancel
						</button>
						<button type="button" className={s.primary} onClick={disconnect}>
							Confirm disconnect
						</button>
					</div>
				) : (
					<button type="button" onClick={() => set(true)}>
						Disconnect…
					</button>
				)}
			</section>
		</div>
	);
}
type Entry = { day?: string; file?: string; name: string; detail?: string; size?: number; body?: string; key?: string };
type Answer = {
	text?: string;
	entries?: Entry[];
	used?: number;
	capacity?: number;
	error?: string;
	state?: string;
	notice?: string;
};
export type Extra = (q: ExtraRequest) => Promise<Answer>;
type Op = ExtraRequest["op"];
type Props = { ask: Extra; download: (items: Item[]) => Promise<void> };
// Unmounting a page or changing the request ignores any late response.
function useRead(ask: Extra, op: Op | undefined, key?: string) {
	const [result, set] = useState<Answer>();
	const [revision, refresh] = useState(0);
	useEffect(() => {
		if (!op) return;
		let active = true;
		set(undefined);
		void ask({ op, key, refresh: revision > 0 })
			.then((r) => {
				if (active) set(r);
			})
			.catch(() => {
				if (active) set({ error: "Request failed. Try again." });
			});
		return () => {
			active = false;
		};
	}, [ask, op, key, revision]);
	return { result, refresh: () => refresh(revision + 1) };
}
function Rows({ result, download }: { result: Answer | undefined; download?: Props["download"] }) {
	if (!result) return <output>Loading from iCloud…</output>;
	if (result.state || result.error) return <p role="alert">{result.error || "Reconnect to iCloud to continue."}</p>;
	return (
		<>
			{result.capacity != null && result.used != null && (
				<>
					<h2>
						{bytes(result.used)} of {bytes(result.capacity)} used
					</h2>
					<progress max={result.capacity || 1} value={result.used} />
					<p>{bytes(Math.max(0, result.capacity - result.used))} available</p>
				</>
			)}
			{result.notice && <p>{result.notice}</p>}
			{result.text && <pre dir="auto">{result.text}</pre>}
			{result.entries?.map(({ name, detail, size, body, file, day }, index) => (
				<Fragment key={file || `${name}-${index}`}>
					{day && day !== result.entries?.[index - 1]?.day && (
						<h3>
							{new Date(`${day}T12:00`).toLocaleDateString(undefined, {
								weekday: "long",
								month: "long",
								day: "numeric",
							})}
						</h3>
					)}
					<article>
						<span>
							{name}
							{detail && <small>{detail}</small>}
						</span>
						{size != null && <b>{bytes(size)}</b>}
						{body && <pre>{body}</pre>}
						{file && download && (
							<button type="button" onClick={() => void download([{ name, key: file }])}>
								Download attachment
							</button>
						)}
					</article>
				</Fragment>
			))}
			{!result.entries?.length && !result.text && result.capacity == null && <p>No items to show.</p>}
		</>
	);
}
function Refresh({
	refresh,
	result,
	label = "Refresh",
}: {
	refresh: () => void;
	result: Answer | undefined;
	label?: string;
}) {
	return (
		<button type="button" title={label} aria-label={label} onClick={refresh} disabled={!result}>
			<RefreshIcon />
		</button>
	);
}
function Reader({ ask, download, entry, close, notes }: Props & { entry: Entry; close: () => void; notes: boolean }) {
	const [completed, include] = useState(false);
	const read = useRead(ask, notes ? "note" : completed ? "completed" : "tasks", entry.key);
	return (
		<div className={s.main}>
			<nav>
				<button type="button" onClick={close}>
					‹ {notes ? "Notes" : "Lists"}
				</button>
				<span className={s.space} />
				{!notes && (
					<label>
						<input type="checkbox" checked={completed} onChange={(e) => include(e.target.checked)} /> Include
						completed
					</label>
				)}
				<Refresh {...read} label={notes ? "Refresh note" : "Refresh reminders"} />
			</nav>
			<div className={s.scroll}>
				<section className={s.content}>
					<h2 dir="auto">{entry.name}</h2>
					<Rows result={read.result} download={download} />
				</section>
			</div>
		</div>
	);
}
function Lists({ ask, download, notes }: Props & { notes: boolean }) {
	const [folder, pick] = useState("");
	const [selected, select] = useState<Entry>();
	const read = useRead(ask, notes ? "folder" : "reminders", folder);
	// Queue the recent summaries before folder discovery on the serial worker.
	const folders = useRead(ask, notes ? "notes" : undefined);
	const result = read.result;
	return (
		<div className={s.body}>
			<div className={s.summaries} data-reading={!!selected}>
				<nav>
					{notes ? (
						<>
							<select
								value={folder}
								aria-label="Notes folder"
								disabled={!folders.result}
								onChange={(e) => {
									pick(e.target.value);
									select(undefined);
								}}
							>
								<option value="">Recent notes · up to 50</option>
								{folders.result?.entries?.map((f) => (
									<option key={f.key} value={f.key}>
										{f.detail && `${f.detail} › `}
										{f.name}
									</option>
								))}
							</select>
							{folders.result?.error && (
								<button type="button" title={folders.result.error} onClick={folders.refresh}>
									Retry folders
								</button>
							)}
						</>
					) : (
						<strong>Reminder lists</strong>
					)}
					<span className={s.space} />
					<Refresh
						result={result}
						refresh={() => {
							select(undefined);
							read.refresh();
							if (!folder && notes) folders.refresh();
						}}
					/>
				</nav>
				<div className={s.scroll} key={folder}>
					{result?.entries?.length ? (
						<>
							<small>
								{result.notice ??
									`${result.entries.length} ${notes ? "note" : "list"}${result.entries.length === 1 ? "" : "s"}`}
							</small>
							{result.entries.map((entry, index) => (
								<button
									key={entry.key || `locked-${index}`}
									type="button"
									aria-pressed={entry === selected}
									disabled={!entry.key}
									onClick={() => select(entry)}
								>
									<b dir="auto">{entry.name}</b>
									{entry.detail && <small>{entry.detail}</small>}
									{entry.body && <span dir="auto">{entry.body}</span>}
								</button>
							))}
						</>
					) : (
						<Rows result={result} />
					)}
				</div>
			</div>
			{selected ? (
				<Reader
					key={selected.key}
					ask={ask}
					notes={notes}
					entry={selected}
					close={() => select(undefined)}
					download={download}
				/>
			) : (
				<p className={s.hint}>
					{!!result?.entries?.length && (notes ? "Select a note to read it." : "Select a list to view reminders.")}
				</p>
			)}
		</div>
	);
}
export function Services({ page, ask, download }: Props & { page: Extract<Page, Op> }) {
	if (page === "notes" || page === "reminders")
		return <Lists notes={page === "notes"} ask={ask} download={download} />;
	return <Overview ask={ask} page={page} />;
}
function monthOf(d: Date) {
	return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}
function Overview({ page, ask }: { page: Extract<keyof typeof titles, Op>; ask: Extra }) {
	const calendar = page === "calendar";
	const [month, select] = useState(() => monthOf(new Date()));
	const read = useRead(ask, page, calendar ? month : undefined);
	const { result } = read;
	function move(offset: number) {
		const d = new Date(`${month}-01T12:00`);
		d.setMonth(d.getMonth() + offset);
		select(monthOf(d));
	}
	return (
		<div className={s.main}>
			<nav>
				{calendar ? (
					<>
						<button type="button" aria-label="Previous month" onClick={() => move(-1)}>
							‹
						</button>
						<input
							aria-label="Calendar month"
							type="month"
							value={month}
							onChange={(e) => {
								if (/^\d{4}-(0[1-9]|1[012])$/.test(e.target.value)) select(e.target.value);
							}}
						/>
						<button type="button" aria-label="Next month" onClick={() => move(1)}>
							›
						</button>
						<button type="button" onClick={() => select(monthOf(new Date()))}>
							This month
						</button>
					</>
				) : (
					<strong>{titles[page]}</strong>
				)}
				<span className={s.space} />
				{(result?.error || !["devices", "family"].includes(page)) && <Refresh {...read} />}
			</nav>
			<div className={s.scroll} key={month}>
				<section className={s.content}>
					{calendar && result?.entries?.length === 0 ? (
						<>
							<h2>
								No events in{" "}
								{new Date(`${month}-01T12:00`).toLocaleDateString(undefined, {
									month: "long",
									year: "numeric",
								})}
							</h2>
							<p>
								iCloud returned no events. Try another month or check that your calendars are stored in iCloud.
							</p>
						</>
					) : (
						<Rows result={result} />
					)}
				</section>
			</div>
		</div>
	);
}
