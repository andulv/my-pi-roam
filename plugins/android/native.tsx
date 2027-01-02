import { Button } from "@earendil-works/elanor-react";
import { formatBytes } from "@earendil-works/pi-roam/v1";
import {
	ChatBubbleIcon,
	ErrorLine,
	FolderIcon,
	HomeIcon,
	ImageIcon,
	RefreshIcon,
	RowNote,
} from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import s from "./android.module.css";
import { Collection } from "./book-view.tsx";
import { type Client, useLoad } from "./client.ts";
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
const extra = ["Feed entries", "Notes", "Contacts", "Calls", "Videos", "Audio", "Documents"] as const;
export type View = (typeof views)[number][0] | (typeof extra)[number];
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
			{(view === "Notes" || view === "Feed entries" || view === "Contacts" || view === "Calls") && (
				<Collection {...client} kind={view} key={`${view}:${tick}`} />
			)}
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
			{
				<div className={s.grid}>
					{categories.map(([label]) => {
						const n = data?.find((v) => v.label === label)?.count;
						const tile = (
							<>
								<span>{label}</span>
								<b>{n?.toLocaleString() ?? "—"}</b>
							</>
						);
						const target =
							views.find(([name]) => name === String(label))?.[0] ?? extra.find((name) => name === label);
						return target ? (
							<button type="button" key={label} className={s.tile} onClick={() => show(target)}>
								{tile}
							</button>
						) : (
							<div className={s.tile} key={label}>
								{tile}
							</div>
						);
					})}
				</div>
			}
			{data && data.length < categories.length && <RowNote>— Not available or not allowed in PlainApp.</RowNote>}
		</section>
	);
}
