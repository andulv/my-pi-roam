// Plain Desktop AppRail + HomeSection / FeatureCard, adapted to Elanor. See PLAIN-DESKTOP-LICENSE.md.

import { CallIcon } from "@earendil-works/elanor-icons-react/call";
import { DialpadIcon } from "@earendil-works/elanor-icons-react/dialpad";
import { MusicNoteIcon } from "@earendil-works/elanor-icons-react/music-note";
import { RssFeedIcon } from "@earendil-works/elanor-icons-react/rss-feed";
import { SmartphoneIcon } from "@earendil-works/elanor-icons-react/smartphone";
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
import { PhoneClipboard } from "./clipboard-view.tsx";
import { phoneNumber } from "./connection.ts";
import type { categories, Status } from "./contract.ts";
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
	"Messages",
	"Calls",
	"Contacts",
	"Notes",
	"Feed entries",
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
	const reload = (
		<IconButton
			hierarchy="tertiary"
			aria-label={`Refresh ${view}`}
			title={`Refresh ${view}`}
			onClick={() => refresh((n) => n + 1)}
		>
			<RefreshIcon />
		</IconButton>
	);
	return (
		<div className={s.shell}>
			<nav className={s.rail} aria-label="Phone">
				{rail.map((label) => {
					const Icon = icons[label];
					return (
						<button
							key={label}
							type="button"
							aria-current={label === view ? "page" : undefined}
							aria-label={label}
							title={label}
							onClick={() => show(label)}
						>
							<Icon size={23} />
							<span>{label}</span>
						</button>
					);
				})}
			</nav>
			<div key={view} className={view === "Home" ? `${s.native} ${s.home}` : s.native}>
				{view === "Home" ? (
					<Home {...client} show={show} key={tick} reload={reload} />
				) : (
					<header className={s.line}>
						<h2>{view}</h2>
						{reload}
					</header>
				)}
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
function Home({ held, manage, show, reload }: Client & Navigate & { reload: React.ReactNode }) {
	const { data: d, pending, error } = useLoad(held, (ctx) => manage.check({}, ctx));
	if (!d)
		return (
			<div className={s.line}>
				{pending ? <RowNote>Connecting to phone…</RowNote> : <ErrorLine text={error} />}
				{reload}
			</div>
		);
	const total = Number(d.info.totalStorage),
		free = Number(d.health.storageAvailable);
	const { batteryLevel, charging } = d.health;
	return (
		<>
			<header className={s.device}>
				<div className={s.identity}>
					<SmartphoneIcon size={34} />
					<div>
						<h2>{d.name}</h2>
						<div className={s.status}>
							<span className={s.connected}>
								{held.data.connection?.host.startsWith("chisel:") ? "Chisel" : "LAN"} · {d.ms} ms
							</span>
							{batteryLevel !== null && (
								<span>
									{batteryLevel}% {charging ? "charging" : "battery"}
								</span>
							)}
						</div>
					</div>
				</div>
				{total > 0 && (
					<div className={s.storage}>
						<span>Storage</span>
						<span>
							{formatBytes(free)} free of {formatBytes(total)}
						</span>
						<progress aria-label="Storage used" value={total - free} max={total} />
					</div>
				)}
				{reload}
			</header>
			<Library show={show} held={held} manage={manage} device={d} />
			<section aria-label="Tools" className={s.tools}>
				<PhoneClipboard held={held} manage={manage} />
				<Dialer held={held} manage={manage} />
			</section>
		</>
	);
}
function DeviceDetails({ info: i, health: h, access, features }: Status) {
	const rows = [
		["Model", `${i.manufacturer} ${i.model}`],
		["System", `${i.osName} ${i.osVersion}`],
		["PlainApp", i.appVersion],
		["Uptime", `${Math.floor(Number(h.uptimeSec) / 3600)} h`],
		[
			"Memory",
			h.memoryAvailable === null
				? formatBytes(Number(i.totalMemory))
				: `${formatBytes(Number(h.memoryAvailable))} free of ${formatBytes(Number(i.totalMemory))}`,
		],
		["Battery", `${h.batteryLevel === null ? "—" : `${h.batteryLevel}%`}${h.charging ? " · Charging" : ""}`],
		["Allowed", access.join(", ") || "None"],
		["Supported", features.join(", ") || "None"],
	];
	return (
		<dl className={s.details}>
			{rows.map(([label, value]) => (
				<div key={label}>
					<dt>{label}</dt>
					<dd>{value}</dd>
				</div>
			))}
		</dl>
	);
}
function Library({ held, manage, show, device }: Client & Navigate & { device: Status }) {
	const { data, pending, error } = useLoad(held, (ctx) => manage.counts({}, ctx));
	const [details, toggle] = useState(false);
	return (
		<section aria-label="Content">
			<div className={s.grid} aria-busy={pending}>
				{content.map((label) => {
					const Icon = icons[label];
					const n = data?.find((v) => v.label === label)?.count;
					return (
						<button type="button" key={label} className={s.tile} data-kind={label} onClick={() => show(label)}>
							<Icon size={29} />
							<span>
								{n !== undefined && <b>{n.toLocaleString()}</b>}
								{label}
							</span>
						</button>
					);
				})}
				<button type="button" className={s.tile} aria-expanded={details} onClick={() => toggle(!details)}>
					<InfoIcon size={29} />
					<span>Device info</span>
				</button>
			</div>
			<ErrorLine text={error} />
			{data && data.length < content.length - 1 && <RowNote>Counts appear where PlainApp allows access.</RowNote>}
			{details && <DeviceDetails {...device} />}
		</section>
	);
}
function Dialer({ held, manage }: Client) {
	const [text, edit] = useState("");
	const [done, report] = useState(false);
	const action = useAction(held);
	const number = phoneNumber(text);
	const label = "Phone number";
	async function submit() {
		const r = await action.run((ctx) => manage.dialer({ number }, ctx));
		if (r.kind === "done") {
			edit("");
			report(true);
		}
	}
	return (
		<section className={s.dialer}>
			<div className={s.toolHeading}>
				<h3>
					<DialpadIcon /> Phone dialer
				</h3>
			</div>
			<div className={s.search}>
				<Input
					type="tel"
					placeholder={label}
					aria-label={label}
					maxLength={24}
					value={text}
					disabled={action.pending}
					onValueChange={(v) => {
						edit(v);
						report(false);
					}}
				/>
				<Button onClick={() => void submit()} disabled={action.pending || !number}>
					Open dialer
				</Button>
			</div>
			<ErrorLine text={action.error} />
			{done && <output>Check the dialer on your phone</output>}
		</section>
	);
}
