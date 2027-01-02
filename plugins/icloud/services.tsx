import { RefreshIcon } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useState } from "react";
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
export type Page = keyof typeof titles;
const groups: Partial<Record<Page, Page[]>> = {
	drive: ["drive", "trash", "storage"],
	calendar: ["calendar", "invites"],
	account: ["account", "devices", "find", "family", "aliases"],
};
const tabs: Page[] = ["photos", "drive", "notes", "reminders", "calendar", "account"];
export function Navigation({ page, change, services }: { page: Page; change: (p: Page) => void; services: boolean }) {
	const section = tabs.find((t) => groups[t]?.includes(page)) ?? page;
	const links = services && groups[section];
	return (
		<>
			<header>
				<strong>iCloud</strong>
				<div className={s.tabs}>
					{tabs.map((t) =>
						!services && t !== "photos" && t !== "drive" && t !== "account" ? null : (
							<button key={t} type="button" aria-pressed={t === section} onClick={() => change(t)}>
								{titles[t]}
							</button>
						),
					)}
				</div>
			</header>
			{links && (
				<nav className={s.links} aria-label={titles[section]}>
					{links.map((p) => (
						<button type="button" key={p} aria-pressed={p === page} onClick={() => change(p)}>
							{p === "drive" ? "Files" : p === "calendar" ? "Agenda" : p === "account" ? "Session" : titles[p]}
						</button>
					))}
				</nav>
			)}
		</>
	);
}
export function Session({ disconnect }: { disconnect: () => void }) {
	const [confirm, set] = useState(false);
	return (
		<div className={s.scroll}>
			<section className={s.content}>
				<h2>Connected to iCloud</h2>
				<p>
					Read-only access through this Pi server. Disconnecting removes the saved session here for everyone using
					this iCloud tab.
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
type Entry = { file?: string; name: string; detail?: string; size?: number; body?: string; key?: string };
type Answer = {
	month?: string;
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
function useRead(ask: Extra, op: Op, key?: string) {
	const [result, set] = useState<Answer>();
	const [revision, refresh] = useState(0);
	useEffect(() => {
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
			{result.entries?.map(({ name, detail, size, body, file }, index) => (
				<article key={file || `${name}-${index}`}>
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
			))}
			{!result.entries?.length && !result.text && result.capacity == null && <p>No items to show.</p>}
		</>
	);
}
function Refresh({ refresh, result }: { refresh: () => void; result: Answer | undefined }) {
	return (
		<button type="button" title="Refresh" aria-label="Refresh" onClick={refresh} disabled={!result}>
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
				<Refresh {...read} />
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
function Folders({ ask, folder, choose }: { ask: Extra; folder: string; choose: (key: string) => void }) {
	const { result, refresh } = useRead(ask, "notes");
	return (
		<>
			<select value={folder} aria-label="Notes folder" onChange={(e) => choose(e.target.value)}>
				<option value="">Recent notes · up to 50</option>
				{result?.entries?.map((f) => (
					<option key={f.key} value={f.key}>
						{f.detail && `${f.detail} › `}
						{f.name}
					</option>
				))}
			</select>
			{result?.error && (
				<button type="button" title={result.error} onClick={refresh}>
					Retry folders
				</button>
			)}
		</>
	);
}
function Lists({ ask, download, notes }: Props & { notes: boolean }) {
	const [folder, pick] = useState("");
	const [selected, select] = useState<Entry>();
	const read = useRead(ask, notes ? "folder" : "reminders", folder);
	const result = read.result;
	return (
		<div className={s.body}>
			<div className={s.summaries} data-reading={!!selected}>
				<nav>
					{notes ? (
						<Folders
							ask={ask}
							folder={folder}
							choose={(key) => {
								pick(key);
								select(undefined);
							}}
						/>
					) : (
						<strong>Reminder lists</strong>
					)}
					<span className={s.space} />
					<Refresh
						result={result}
						refresh={() => {
							select(undefined);
							read.refresh();
						}}
					/>
				</nav>
				<div className={s.scroll} key={folder}>
					{result?.entries?.length ? (
						<>
							<small>{result.notice ?? `${result.entries.length} ${notes ? "notes" : "lists"}`}</small>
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
function Overview({ page, ask }: { page: Extract<Page, Op>; ask: Extra }) {
	const [month, select] = useState("");
	const read = useRead(ask, page, page === "calendar" ? month : undefined);
	const { result } = read;
	return (
		<div className={s.main}>
			<nav>
				<strong>{titles[page]}</strong>
				{result?.month && (
					<input
						aria-label="Calendar month"
						type="month"
						value={result.month}
						onChange={(e) => select(e.target.value)}
					/>
				)}
				<span className={s.space} />
				{(result?.error || !["devices", "family"].includes(page)) && <Refresh {...read} />}
			</nav>
			<div className={s.scroll} key={month}>
				<section className={s.content}>
					<Rows result={result} />
				</section>
			</div>
		</div>
	);
}
