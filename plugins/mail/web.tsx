import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import {
	ArrowBackIcon,
	KeyIcon,
	pageHold,
	RefreshIcon,
	SearchIcon,
	SettingsIcon,
	type ThingViewProps,
	thingPage,
	useAction,
} from "@earendil-works/pi-roam/v1/web";
import { SessionParts } from "@earendil-works/pi-roam/v1/web/transcript";
import { type ReactNode, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { AttachmentHost, attachmentPart } from "./attachment-pane.tsx";
import { Attachments } from "./attachments.tsx";
import { MicrosoftConnection, Registration } from "./connect.tsx";
import { type Folder, type Letter, Mailbox, MicrosoftApp, Reader, type Row, type Status } from "./contract.ts";
import { FolderList, FolderPopup, type Layout, LayoutButtons, MailSplit, useFolderSidebar } from "./layout.tsx";
import s from "./mail.module.css";
import { MailIcon, MailTabIcons, useMailTab } from "./mail-icon.tsx";
import { safeMarkup } from "./markup.ts";
import { messages } from "./messages.ts";
export default defineFacet((_host, self) => {
	thingPage(self, MicrosoftApp, {
		title: messages.message("microsoft"),
		icon: KeyIcon,
		configuration: true,
		views: [],
		settings: { component: Registration, read: ["client"] },
	});
	thingPage(self, Mailbox, {
		title: messages.message("title"),
		icon: MailIcon,
		views: [{ id: Reader, title: messages.message("view"), area: "main", component: MailPage, read: ["ready"] }],
	});
	pageHold(self, MailTabIcons);
	self.contribute(SessionParts, [attachmentPart]);
	self.contribute(Translations, messages.translations);
});
type Props = ThingViewProps<typeof Mailbox, ["ready"]>;
export type Held = Props["held"];
function MailPage({ held, thing, workspace }: Props) {
	useMailTab(thing);
	if (!held.data.ready) return null;
	return (
		<AttachmentHost key={thing} {...{ held, thing, workspace }}>
			<Client held={held} thing={thing} />
		</AttachmentHost>
	);
}
function syncLabel(status?: Status) {
	if (status?.phase) return `${status.phase}…`;
	if (!status?.last) return status?.host ? "Not yet synced" : "Read-only IMAP";
	const last = new Date(status.last);
	const today = last.toDateString() === new Date().toDateString();
	const time = last.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
	if (!today) return `Synced ${last.toLocaleDateString()} · ${time}`;
	return `Synced ${time} · ${status.minutes ? `Every ${status.minutes} min` : "Manual"}`;
}
function Client({ held, thing }: Pick<Props, "held" | "thing">) {
	const [provider, setProvider] = useState("password");
	const read = held.can.read,
		manage = held.can.manage;
	const [status, setStatus] = useState<Status>();
	const [settings, setSettings] = useState(false);
	const [error, setError] = useState("");
	const { overlap } = useAction(held);
	const action = useAction(held);
	const poll = useCallback(async () => {
		if (!read) return;
		const r = await overlap((ctx) => read.status({}, ctx));
		if (r.kind === "done") setStatus(r.value);
		else setError(r.error);
	}, [read, overlap]);
	useEffect(() => {
		void poll();
		const timer = setInterval(() => void poll(), status?.phase ? 1800 : 15000);
		return () => clearInterval(timer);
	}, [poll, status?.phase]);
	const configured = !!status?.host;
	const setup = !!status && (!configured || settings);
	const fail = error || action.error || (!status?.phase && status?.error);
	const address = status?.email || (status?.user.includes("@") ? status.user : "Mail");
	const sync = syncLabel(status);
	const details = status?.last
		? `Last synced ${new Date(status.last).toLocaleString()} · ${status.minutes ? `Every ${status.minutes} min` : "Manual"}`
		: sync;
	const toolbar = (folderControl?: ReactNode, search?: ReactNode) => (
		<>
			<header className={s.bar}>
				{folderControl}
				<div className={s.account}>
					<div className={s.identity}>
						<strong title={address}>{address}</strong>
						<small title={details}>{sync}</small>
					</div>
					{manage && configured && (
						<button
							type="button"
							className={s.icon}
							title="Refresh"
							aria-label="Refresh"
							disabled={action.pending || !!status.phase}
							onClick={async () => {
								setError("");
								const r = await action.run((ctx) => manage.refresh({}, ctx));
								if (r.kind === "done") setError(r.value.error);
								await poll();
							}}
						>
							<RefreshIcon />
						</button>
					)}
				</div>
				{search}
				{manage && configured && (
					<button
						type="button"
						className={s.icon}
						title={settings ? "Back to mail" : "Settings"}
						aria-label={settings ? "Back to mail" : "Settings"}
						onClick={() => {
							setSettings(!settings);
							setError("");
						}}
					>
						{settings ? <ArrowBackIcon /> : <SettingsIcon />}
					</button>
				)}
			</header>
			{fail && (
				<div className={s.failure} role="alert">
					{fail}
				</div>
			)}
		</>
	);
	return (
		<section className={s.shell}>
			{status && !setup && status.available && read ? (
				<Browser thing={thing} held={held} stamp={status.last} toolbar={toolbar} />
			) : (
				toolbar()
			)}
			{setup && manage && (
				<div className={s.form}>
					<h2>{configured ? "Account settings" : "Connect a mailbox"}</h2>
					<p>
						Mail is copied to this Pi for search. People and agents with Read access to this mailbox can read its
						messages. Check sharing before connecting.
					</p>
					{!configured && (
						<label>
							Account type
							<select
								value={provider}
								onChange={(e) => {
									setProvider(e.target.value);
									setError("");
								}}
							>
								<option value="password">IMAP · Password or app password</option>
								<option value="microsoft">Microsoft 365 / Outlook.com</option>
							</select>
						</label>
					)}
					{(configured ? status.microsoft : provider === "microsoft") ? (
						<MicrosoftConnection
							held={held}
							thing={thing}
							status={status}
							onDone={() => {
								setError("");
								setSettings(false);
								void poll();
							}}
						/>
					) : (
						<form
							className={s.fields}
							onSubmit={async (e) => {
								e.preventDefault();
								const form = e.currentTarget;
								const data = new window.FormData(form);
								const field = (name: string) => String(data.get(name) ?? "").trim();
								setError("");
								const r = await action.run((ctx) =>
									manage.configure(
										{
											host: field("host"),
											user: field("user"),
											email: field("email"),
											port: Number(field("port")),
											minutes: Number(field("minutes")),
											password: String(data.get("password") ?? ""),
										},
										ctx,
									),
								);
								if (r.kind === "done") {
									setError(r.value.error);
									if (!r.value.error) {
										form.reset();
										setSettings(false);
										await poll();
									}
								}
							}}
						>
							<div className={s.inline}>
								<label>
									IMAP server
									<input
										required
										readOnly={configured}
										name="host"
										defaultValue={status.host}
										placeholder="imap.example.com"
									/>
								</label>
								<label>
									TLS port
									<input
										required
										readOnly={configured}
										type="number"
										min="1"
										max="65535"
										name="port"
										defaultValue={status.port}
									/>
								</label>
							</div>
							<label>
								Username
								<input
									required
									readOnly={configured}
									name="user"
									autoComplete="username"
									defaultValue={status.user}
									placeholder="you@example.com"
								/>
							</label>
							<label>
								Email address
								<input
									name="email"
									type="email"
									maxLength={320}
									autoComplete="email"
									defaultValue={status.email ?? ""}
									placeholder={
										status.user.includes("@") ? status.user : "Display address, if different from username"
									}
								/>
							</label>
							<label>
								Password or app password
								<input
									type="password"
									required={!configured}
									autoComplete="current-password"
									name="password"
									placeholder={configured ? "Leave blank to keep current password" : ""}
								/>
							</label>
							<label>
								Refresh interval in minutes (0 for manual only)
								<input name="minutes" required type="number" min="0" max="1440" defaultValue={status.minutes} />
							</label>
							<button type="submit" className={s.primary} disabled={action.pending || !!status.phase}>
								{configured ? "Save changes" : "Connect and sync"}
							</button>
						</form>
					)}
				</div>
			)}
			{!status && !fail && <div className={s.hint}>Opening mailbox…</div>}
			{status && !configured && !manage && (
				<div className={s.hint}>An administrator needs to connect this mailbox.</div>
			)}
			{status && configured && !settings && !status.available && (
				<div className={s.hint}>
					{status.phase
						? "Retrieving and indexing your mail. You can close this tab."
						: "Refresh to retrieve messages."}
				</div>
			)}
		</section>
	);
}
const day = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" });
const dated = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", year: "numeric" });
const clock = new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit" });
function Timestamp({ seconds }: { seconds: number }) {
	const date = new Date(seconds * 1000);
	if (!Number.isFinite(date.getTime())) return null;
	const format = date.getFullYear() === new Date().getFullYear() ? day : dated;
	return (
		<time className={s.timestamp} dateTime={date.toISOString()} title={date.toLocaleString()}>
			{format.format(date)}
			<br />
			{clock.format(date)}
		</time>
	);
}
function correspondents(row: Row) {
	if (!row.recipients) return row.from || "Unknown sender";
	const { to, cc } = row.recipients;
	return [to && `To: ${to}`, cc && `Cc: ${cc}`].filter(Boolean).join(" · ") || "Undisclosed recipients";
}
function Browser({
	thing,
	held,
	stamp,
	toolbar,
}: Pick<Props, "thing" | "held"> & {
	stamp: string;
	toolbar: (folderControl: ReactNode, search: ReactNode) => ReactNode;
}) {
	const [layout, change] = useState<Layout>("split");
	const selectedRow = useRef<HTMLButtonElement>(null);
	const sidebar = useFolderSidebar(thing);

	const read = held.can.read!;
	const { overlap } = useAction(held);
	const [folders, setFolders] = useState<Folder[]>([]),
		[folder, pick] = useState<string>(),
		[query, search] = useState(""),
		[input, type] = useState("");
	const [threads, toggle] = useState(false),
		[offset, page] = useState(0),
		[rows, setRows] = useState<Row[]>(),
		[more, setMore] = useState(false);
	const [id, select] = useState(""),
		[error, setError] = useState(""),
		[folderError, setFolderError] = useState("");
	useEffect(() => {
		if (!stamp) return;
		let active = true;
		void overlap((ctx) => read.folders({}, ctx)).then((r) => {
			if (!active) return;
			if (r.kind === "failed") {
				setFolderError(r.error);
				return;
			}
			const items = r.value.folders;
			setFolderError(r.value.error);
			setFolders(items);
			pick((old) => old ?? items.find((f) => /^inbox$/i.test(f.name))?.name ?? "");
		});
		return () => {
			active = false;
		};
	}, [read, overlap, stamp]);
	useEffect(() => {
		if (!stamp || folder === undefined) return;
		let active = true;
		setRows(undefined);
		setError("");
		void overlap((ctx) => read.list({ folder, query, threads, offset }, ctx)).then((r) => {
			if (!active) return;
			if (r.kind === "failed") {
				setError(r.error);
				return;
			}
			setError(r.value.error);
			setRows(r.value.rows);
			setMore(r.value.more);
		});
		return () => {
			active = false;
		};
	}, [folder, query, threads, offset, read, overlap, stamp]);
	// On a phone the first selection makes room for the reader below the list.
	useLayoutEffect(() => {
		if (id && selectedRow.current?.offsetHeight) selectedRow.current.scrollIntoView({ block: "nearest" });
	}, [id]);
	function clearSelection() {
		select("");
		if (layout === "reader") change("list");
	}
	function reset() {
		clearSelection();
		page(0);
	}
	const choose = (name: string) => {
		pick(name);
		reset();
	};
	return (
		<>
			{toolbar(
				<FolderPopup {...{ folder, folders, choose, sidebar }} />,
				<form
					className={s.search}
					onSubmit={(e) => {
						e.preventDefault();
						search(input.trim());
						reset();
					}}
				>
					<LayoutButtons layout={layout} change={change} selected={!!id} />
					<div className={s.query}>
						<input
							aria-label="Notmuch search"
							type="search"
							value={input}
							placeholder="Search mail · from:alice subject:invoice"
							onChange={(e) => {
								type(e.target.value);
								if (!e.target.value) {
									search("");
									reset();
								}
							}}
						/>
						<button type="submit" title="Search" aria-label="Search" className={s.icon}>
							<SearchIcon />
						</button>
					</div>
					<fieldset className={s.grouping} aria-label="Group by">
						{["Messages", "Threads"].map((label) => {
							const grouped = label === "Threads";
							return (
								<button
									key={label}
									type="button"
									aria-pressed={threads === grouped}
									onClick={() => {
										if (threads === grouped) return;
										toggle(grouped);
										reset();
									}}
								>
									{label}
								</button>
							);
						})}
					</fieldset>
				</form>,
			)}
			{(folderError || error) && (
				<div role="alert" className={s.failure}>
					{folderError || error}
				</div>
			)}
			<div className={s.panes} ref={sidebar.ref} data-docked={sidebar.docked}>
				{sidebar.docked && <FolderList {...{ folder, folders, choose }} />}
				<MailSplit
					thing={thing}
					layout={layout}
					selected={!!id}
					list={
						<>
							<div className={s.results} key={`${folder}:${query}:${offset}:${threads}`}>
								{!rows && !error && <div className={s.hint}>Searching…</div>}
								{rows?.length === 0 && !error && (
									<div className={s.hint}>No messages {query ? "match this search" : "here"}.</div>
								)}
								{rows?.map((row, i) => (
									<button
										key={row.id}
										ref={id === row.id ? selectedRow : undefined}
										type="button"
										aria-pressed={id === row.id}
										className={s.row}
										title={`${correspondents(row)} — ${row.subject}`}
										onClick={() => {
											select(row.id);
											if (layout === "list") change("reader");
										}}
										onKeyDown={(e) => {
											const step = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
											if (!step) return;
											e.preventDefault();
											const next = rows[i + step];
											if (next) {
												select(next.id);
												(step > 0
													? e.currentTarget.nextElementSibling
													: (e.currentTarget.previousElementSibling as HTMLElement)
												)
													?.closest("button")
													?.focus();
											}
										}}
									>
										<span className={s.sender}>
											{row.unread && <i role="img" aria-label="Unread" />}
											<strong>{correspondents(row)}</strong>
										</span>
										<Timestamp seconds={row.date} />
										<span className={s.subject}>
											{row.attachment ? "📎 " : ""}
											{row.subject || "(No subject)"}
											{row.count > 1 ? ` (${row.count})` : ""}
										</span>
									</button>
								))}
							</div>
							<div className={s.pager}>
								<button
									type="button"
									disabled={!offset}
									onClick={() => {
										page(offset - 40);
										clearSelection();
									}}
								>
									Previous
								</button>
								<small>{rows?.length ? `${offset + 1}–${offset + rows.length}` : ""}</small>
								<button
									type="button"
									disabled={!more || !rows}
									onClick={() => {
										page(offset + 40);
										clearSelection();
									}}
								>
									Next
								</button>
							</div>
						</>
					}
					reader={
						<article className={s.reader} key={id}>
							{id ? (
								<Detail {...{ held, id, threads }} />
							) : (
								<div className={s.hint}>Choose a message to read</div>
							)}
						</article>
					}
				/>
			</div>
		</>
	);
}
function Detail({ held, id, threads }: { held: Held; id: string; threads: boolean }) {
	const read = held.can.read!;
	const { overlap } = useAction(held);
	const [letters, setLetters] = useState<Letter[]>(),
		[error, setError] = useState("");
	useEffect(() => {
		let active = true;
		void overlap((ctx) => read.openMail({ id, thread: threads }, ctx)).then((r) => {
			if (!active) return;
			if (r.kind === "failed") setError(r.error);
			else {
				setError(r.value.error);
				setLetters(r.value.letters);
			}
		});
		return () => {
			active = false;
		};
	}, [id, threads, overlap, read]);
	return (
		<>
			{error && (
				<div className={s.failure} role="alert">
					{error}
				</div>
			)}
			{!letters && !error && <p>Opening…</p>}
			{letters?.length === 0 && !error && <p>Message no longer available.</p>}
			{letters?.map((m, i) => (
				<section className={s.letter} key={m.id}>
					{!i && <h2>{m.subject || "(No subject)"}</h2>}
					<div className={s.meta}>
						<strong>{m.from}</strong>
						<small>{new Date(m.date * 1000).toLocaleString()}</small>
					</div>
					<small>To: {m.to}</small>
					{m.cc && <small>Cc: {m.cc}</small>}
					<Body m={m} />
					{m.files.length > 0 && <Attachments held={held} message={m} />}
				</section>
			))}
		</>
	);
}
function Body({ m }: { m: Letter }) {
	const [html, toggle] = useState(!m.plain);
	const markup = useMemo(() => (html && m.html ? safeMarkup(m.html) : ""), [html, m.html]);
	return (
		<>
			{m.html && m.plain && (
				<button type="button" onClick={() => toggle(!html)}>
					{html ? "Plain text" : "Formatted text"}
				</button>
			)}
			{markup ? (
				<iframe title="Formatted message · remote content blocked" sandbox="" srcDoc={markup} />
			) : (
				<p className={s.body}>{m.plain || "No text body."}</p>
			)}
		</>
	);
}
