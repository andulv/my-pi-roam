// Plain Desktop AppRail + HomeSection / FeatureCard, adapted to Elanor. See PLAIN-DESKTOP-LICENSE.md.
import { CallIcon } from "@earendil-works/elanor-icons-react/call";
import { MusicNoteIcon } from "@earendil-works/elanor-icons-react/music-note";
import { RssFeedIcon } from "@earendil-works/elanor-icons-react/rss-feed";
import { VideocamIcon } from "@earendil-works/elanor-icons-react/videocam";
import { Button, IconButton, Input } from "@earendil-works/elanor-react";
import { formatBytes } from "@earendil-works/pi-roam/v1";
import {
	AppsIcon,
	ChatBubbleIcon,
	DescriptionIcon,
	EditSquareIcon,
	ErrorLine,
	FolderIcon,
	HomeIcon,
	ImageIcon,
	InfoIcon,
	PersonIcon,
	RefreshIcon,
	RowNote,
	useAction,
} from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import s from "./android.module.css";
import { Collection } from "./book-view.tsx";
import { type Client, useLoad } from "./client.ts";
import { phoneNumber } from "./connection.ts";
import type { categories } from "./contract.ts";
import { Files, MediaList } from "./files-view.tsx";
import { Messages } from "./messages-view.tsx";
import { Photos } from "./photos-view.tsx";

const rail = ["Home", "Files", "Audio", "Photos", "Videos", "Messages"] as const;
const content = [
	"Audio",
	"Photos",
	"Videos",
	"Documents",
	"Files",
	"Apps",
	"Notes",
	"Feed entries",
	"Messages",
	"Calls",
	"Contacts",
] as const;
export type View = "Home" | "Files" | (typeof categories)[number][0];
const icons = {
	Home: HomeIcon,
	Files: FolderIcon,
	Audio: MusicNoteIcon,
	Photos: ImageIcon,
	Videos: VideocamIcon,
	Messages: ChatBubbleIcon,
	Documents: DescriptionIcon,
	Apps: AppsIcon,
	Notes: EditSquareIcon,
	"Feed entries": RssFeedIcon,
	Calls: CallIcon,
	Contacts: PersonIcon,
};
export function Native(client: Client) {
	const [view, show] = useState<View>("Home");
	const [tick, refresh] = useState(0);
	return (
		<div className={s.shell}>
			<nav className={s.rail} aria-label="Phone">
				{rail.map((label) => {
					const Icon = icons[label];
					return (
						<IconButton
							key={label}
							hierarchy={label === view ? "secondary" : "tertiary"}
							aria-pressed={label === view}
							aria-label={label}
							title={label}
							onClick={() => show(label)}
						>
							<Icon size={22} />
						</IconButton>
					);
				})}
			</nav>
			<div key={view} className={s.native}>
				<div className={s.line}>
					<strong>{view}</strong>
					<IconButton
						hierarchy="tertiary"
						aria-label="Refresh"
						title="Refresh"
						onClick={() => refresh((n) => n + 1)}
					>
						<RefreshIcon />
					</IconButton>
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
			<div className={s.line}>
				<h2>{d.name}</h2>
				<RowNote>
					{battery === null ? "" : `${battery}%${h.charging ? " ⚡" : ""} · `}
					{held.data.connection?.host.startsWith("chisel:") ? held.data.connection.host : "LAN"} · {d.ms} ms
				</RowNote>
			</div>
			<Library
				show={show}
				held={held}
				manage={manage}
				storage={`${formatBytes(free)} free of ${formatBytes(total)}`}
			/>
			<section>
				<h3>Tools</h3>
				<div className={s.stats}>
					<Quick held={held} manage={manage} dial={false} />
					<Quick held={held} manage={manage} dial />
				</div>
			</section>
			<details className={s.info}>
				<summary>
					<InfoIcon /> Device information
				</summary>
				<div className={s.details}>
					<div>
						{i.manufacturer} {i.model} · {i.osName} {i.osVersion}
					</div>
					<div>
						Battery {battery === null ? "—" : `${battery}%`}
						{h.charging ? " · Charging" : ""}
					</div>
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
function Library({ held, manage, show, storage }: Client & Navigate & { storage: string }) {
	const { data, pending, error } = useLoad(held, (ctx) => manage.counts({}, ctx));
	return (
		<section>
			<h3>Content</h3>
			<ErrorLine text={error} />
			{pending && <RowNote>Loading counts…</RowNote>}
			<div className={s.grid}>
				{content.map((label) => {
					const Icon = icons[label];
					const n = data?.find((v) => v.label === label)?.count;
					return (
						<button type="button" key={label} className={s.tile} onClick={() => show(label)}>
							<Icon size={32} />
							<span>
								{n !== undefined && <b>{n.toLocaleString()}</b>}
								{label}
							</span>
							{label === "Files" && <small>{storage}</small>}
						</button>
					);
				})}
			</div>
			{data && data.length < content.length - 1 && <RowNote>Counts appear where PlainApp allows access.</RowNote>}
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
			<h3>{dial ? "Call phone" : "Send to phone clipboard"}</h3>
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
