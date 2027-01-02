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
type Entry = { file?: string; name: string; detail?: string; size?: number; body?: string; request?: ExtraRequest };
type Answer = {
	month?: string;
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
function Rows({
	result,
	choose,
	download,
}: {
	result: Answer | undefined;
	choose: (entry: Entry) => void;
	download: Props["download"];
}) {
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
			{result.entries?.map((entry, index) => {
				const { name, detail, size, body, request, file } = entry;
				const content = (
					<>
						<span>
							{name}
							{detail && <small>{detail}</small>}
						</span>
						{size != null && <b>{bytes(size)}</b>}
						{request && "›"}
					</>
				);
				const key = request?.key || `${name}-${index}`;
				return request ? (
					<button key={key} type="button" onClick={() => choose(entry)}>
						{content}
					</button>
				) : (
					<article key={key}>
						{content}
						{body && <pre>{body}</pre>}
						{file && (
							<button type="button" onClick={() => void download([{ name, key: file }])}>
								Download attachment
							</button>
						)}
					</article>
				);
			})}
			{!result.entries?.length && result.capacity == null && <p>No items to show.</p>}
		</>
	);
}
export function Services({ page, ask, download }: Props & { page: Extract<Page, Op> }) {
	const [path, set] = useState<Entry[]>([]);
	const current = path.at(-1);
	const { op, key } = current?.request ?? { op: page };
	const [month, select] = useState("");
	const { result, refresh } = useRead(ask, op, op === "calendar" ? month : key);
	return (
		<div className={s.main}>
			<nav>
				{current && (
					<button type="button" onClick={() => set(path.slice(0, -1))}>
						‹ Back
					</button>
				)}
				<strong>{current?.name ?? titles[page]}</strong>
				{result?.month && (
					<input
						aria-label="Calendar month"
						type="month"
						value={result.month}
						onChange={(e) => select(e.target.value)}
					/>
				)}
				<span className={s.space} />
				{(result?.error || !["devices", "family"].includes(op)) && (
					<button type="button" aria-label="Refresh" title="Refresh" onClick={refresh} disabled={!result}>
						<RefreshIcon />
					</button>
				)}
			</nav>
			<div className={s.scroll} key={key || op}>
				<section className={s.content}>
					<Rows result={result} choose={(entry) => set([...path, entry])} download={download} />
				</section>
			</div>
		</div>
	);
}
