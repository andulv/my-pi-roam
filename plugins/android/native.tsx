import { Button, Input } from "@earendil-works/elanor-react";
import { formatBytes } from "@earendil-works/pi-roam/v1";
import {
	ChatBubbleIcon,
	ErrorLine,
	FolderIcon,
	HomeIcon,
	ImageIcon,
	RefreshIcon,
	RowNote,
	useAction,
} from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import s from "./android.module.css";
import { Collection } from "./book-view.tsx";
import { type Client, useLoad } from "./client.ts";
import { phoneNumber } from "./connection.ts";
import { categories } from "./contract.ts";
import { Files, MediaList } from "./files-view.tsx";
import { Messages } from "./messages-view.tsx";
import { Photos } from "./photos-view.tsx";

const views = [
	["Home", HomeIcon],
	["Files", FolderIcon],
	["Photos", ImageIcon],
	["Messages", ChatBubbleIcon],
] as const;
export type View = (typeof views)[number][0] | (typeof categories)[number][0];
export function Native(client: Client) {
	const [view, show] = useState<View>("Home");
	const [tick, refresh] = useState(0);
	return (
		<div className={s.native}>
			<div className={s.line}>
				<nav className={s.nav}>
					{views.map(([label, Icon]) => (
						<Button
							hierarchy={label === view ? "secondary" : "tertiary"}
							aria-pressed={label === view}
							key={label}
							onClick={() => show(label)}
						>
							<Icon />
							{label}
						</Button>
					))}
				</nav>
				<Button hierarchy="tertiary" onClick={() => refresh((n) => n + 1)}>
					<RefreshIcon /> Refresh
				</Button>
			</div>
			{view === "Home" && <Home {...client} show={show} key={tick} />}
			{view === "Files" && <Files {...client} key={tick} />}
			{(view === "Notes" ||
				view === "Feed entries" ||
				view === "Apps" ||
				view === "Contacts" ||
				view === "Calls") && <Collection {...client} kind={view} key={`${view}:${tick}`} />}
			{view === "Messages" && <Messages {...client} key={tick} />}
			{(view === "Videos" || view === "Audio" || view === "Documents") && (
				<MediaList {...client} key={`${view}:${tick}`} kind={view} />
			)}
			{view === "Photos" && <Photos {...client} key={tick} />}
		</div>
	);
}
type Navigate = { show: (view: View) => void };
function Home({ held, manage, show }: Client & Navigate) {
	const { data: d, pending, error } = useLoad(held, (ctx) => manage.check({}, ctx));
	if (!d)
		return (
			<>
				<ErrorLine text={error} />
				{pending && <RowNote>Connecting to phone…</RowNote>}
			</>
		);
	const { info: i, health: h } = d;
	const total = Number(i.totalStorage),
		free = Number(h.storageAvailable);
	const battery = h.batteryLevel;
	return (
		<>
			<header>
				<h2>{d.name}</h2>
				<RowNote>
					{i.manufacturer} {i.model} · {i.osName} {i.osVersion} ·{" "}
					{held.data.connection?.host === "chisel" ? "Chisel" : "LAN"} · {d.ms} ms
				</RowNote>
			</header>
			<div className={s.stats}>
				<div className={s.tile}>
					<span>Battery{h.charging ? " · Charging" : ""}</span>
					<b>{battery === null ? "—" : `${battery}%`}</b>
					{battery !== null && <progress max={100} value={battery} />}
				</div>
				<div className={s.tile}>
					<span>Storage · {formatBytes(free)} free</span>
					<b>{formatBytes(total)} total</b>
					{total > 0 && <progress max={total} value={total - free} />}
				</div>
			</div>
			<Library show={show} held={held} manage={manage} />
			<div className={s.stats}>
				<Quick held={held} manage={manage} dial={false} />
				<Quick held={held} manage={manage} dial />
			</div>
			<details>
				<summary>Device information</summary>
				<div className={s.details}>
					<div>
						PlainApp {i.appVersion} · Uptime {Math.floor(Number(h.uptimeSec) / 3600)} h
					</div>
					<div>
						Memory · {formatBytes(Number(i.totalMemory))}
						{h.memoryAvailable !== null ? ` · ${formatBytes(Number(h.memoryAvailable))} free` : ""}
					</div>
					<div>Allowed · {d.access.join(", ") || "None"}</div>
					<div>Supported · {d.features.join(", ") || "None"}</div>
				</div>
			</details>
		</>
	);
}
function Library({ held, manage, show }: Client & Navigate) {
	const { data, pending, error } = useLoad(held, (ctx) => manage.counts({}, ctx));
	return (
		<section>
			<h3>Library</h3>
			<ErrorLine text={error} />
			{pending && <RowNote>Loading counts…</RowNote>}
			<div className={s.grid}>
				{categories.map(([label]) => {
					const n = data?.find((v) => v.label === label)?.count;
					return (
						<button type="button" key={label} className={s.tile} onClick={() => show(label)}>
							<span>{label}</span>
							<b>{n?.toLocaleString() ?? "—"}</b>
						</button>
					);
				})}
			</div>
			{data && data.length < categories.length && <RowNote>— Not available or not allowed in PlainApp.</RowNote>}
		</section>
	);
}
function Quick({ held, manage, dial }: Client & { dial: boolean }) {
	const [text, edit] = useState("");
	const [done, report] = useState(false);
	const action = useAction(held);
	const number = phoneNumber(text);
	const label = dial ? "Phone number" : "Text to copy";
	async function submit() {
		const r = await action.run((ctx) => (dial ? manage.dialer({ number }, ctx) : manage.clipboard({ text }, ctx)));
		if (r.kind === "done") {
			edit("");
			report(true);
		}
	}
	return (
		<section>
			<h3>{dial ? "Phone dialer" : "Phone clipboard"}</h3>
			<div className={s.search}>
				<Input
					placeholder={label}
					aria-label={label}
					maxLength={dial ? 24 : 8192}
					value={text}
					disabled={action.pending}
					onValueChange={(v) => {
						edit(v);
						report(false);
					}}
				/>
				<Button
					hierarchy="secondary"
					onClick={() => void submit()}
					disabled={action.pending || !(dial ? number : text.trim())}
				>
					{dial ? "Open dialer" : "Copy"}
				</Button>
			</div>
			<ErrorLine text={action.error} />
			{done && <output>{dial ? "Check the dialer on your phone" : "Copied to phone"}</output>}
		</section>
	);
}
