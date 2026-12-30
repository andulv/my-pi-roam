import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { InboxIcon, type ThingViewProps, thingPage, useAction } from "@earendil-works/pi-roam/v1/web";
import { useCallback, useEffect, useMemo, useState } from "react";
import { type Folder, type Letter, Mailbox, Reader, type Row, type Status } from "./contract.ts";
import s from "./mail.module.css";
import { messages } from "./messages.ts";
export default defineFacet((_host, self) => {
	thingPage(self, Mailbox, {
		title: messages.message("title"),
		icon: InboxIcon,
		views: [{ id: Reader, title: messages.message("view"), area: "main", component: MailPage, read: ["ready"] }],
	});
	self.contribute(Translations, messages.translations);
});
type Props = ThingViewProps<typeof Mailbox, ["ready"]>;
type Held = Props["held"];
function MailPage({ held, thing }: Props) {
	if (!held.data.ready) return null;
	return <Client key={thing} held={held} />;
}
function Client({ held }: { held: Held }) {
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
	return (
		<section className={s.shell}>
			<header className={s.bar}>
				<div className={s.account}>
					<InboxIcon />
					<div>
						<strong>{status?.user || "Mail"}</strong>
						<small>
							{status?.phase
								? `${status.phase}…`
								: status?.last
									? `Synced ${new Date(status.last).toLocaleString()} · ${status.minutes ? `Every ${status.minutes} min` : "Manual"}`
									: configured
										? "Not yet synced"
										: "Read-only IMAP"}
						</small>
					</div>
				</div>
				{manage && configured && (
					<>
						<button
							type="button"
							disabled={action.pending || !!status.phase}
							onClick={async () => {
								setError("");
								const r = await action.run((ctx) => manage.refresh({}, ctx));
								if (r.kind === "done") setError(r.value.error);
								await poll();
							}}
						>
							↻ Refresh
						</button>
						<button
							type="button"
							onClick={() => {
								setSettings(!settings);
								setError("");
							}}
						>
							{settings ? "Back" : "Settings"}
						</button>
					</>
				)}
			</header>
			{fail && (
				<div className={s.failure} role="alert">
					{fail}
				</div>
			)}
			{setup && manage && (
				<form
					className={s.form}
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
					<h2>{configured ? "Account settings" : "Connect a mailbox"}</h2>
					<p>
						Mail is copied to this Pi for search. People and agents with Read access to this mailbox can read its
						messages. Check sharing before connecting.
					</p>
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
			{status && !setup && status.available && read && <Browser held={held} stamp={status.last} />}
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
const when = (seconds: number) =>
	new Date(seconds * 1000).toLocaleDateString(undefined, {
		month: "short",
		day: "numeric",
		year: new Date(seconds * 1000).getFullYear() !== new Date().getFullYear() ? "numeric" : undefined,
	});
function Browser({ held, stamp }: { held: Held; stamp: string }) {
	const read = held.can.read!;
	const { overlap } = useAction(held);
	const [folders, setFolders] = useState<Folder[]>([]),
		[folder, pick] = useState<string>(),
		[query, search] = useState(""),
		[input, type] = useState("");
	const [threads, toggle] = useState(true),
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
	function reset() {
		select("");
		page(0);
	}
	const choose = (name: string) => {
		pick(name);
		reset();
	};
	return (
		<>
			<form
				className={s.search}
				onSubmit={(e) => {
					e.preventDefault();
					search(input.trim());
					reset();
				}}
			>
				<select aria-label="Folder" value={folder ?? ""} onChange={(e) => choose(e.target.value)}>
					<option value="">All mail</option>
					{folders.map((f) => (
						<option key={f.name} value={f.name}>
							{f.name} ({f.total})
						</option>
					))}
				</select>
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
				<button type="submit">Search</button>
				<select
					aria-label="Group by"
					value={threads ? "threads" : "messages"}
					onChange={(e) => {
						toggle(e.target.value === "threads");
						reset();
					}}
				>
					<option value="threads">Threads</option>
					<option value="messages">Messages</option>
				</select>
			</form>
			{(folderError || error) && (
				<div role="alert" className={s.failure}>
					{folderError || error}
				</div>
			)}
			<div className={s.panes} data-reading={!!id}>
				<nav aria-label="Folders" className={s.folders}>
					{[{ name: "", unread: 0, total: 0 }, ...folders].map((f) => (
						<button
							key={f.name}
							type="button"
							aria-pressed={folder === f.name}
							onClick={() => choose(f.name)}
							title={f.name ? `${f.total} messages` : ""}
						>
							<span>{f.name || "All mail"}</span>
							{f.unread > 0 && <b>{f.unread}</b>}
						</button>
					))}
				</nav>
				<div className={s.list}>
					<div className={s.results} key={`${folder}:${query}:${offset}:${threads}`}>
						{!rows && !error && <div className={s.hint}>Searching…</div>}
						{rows?.length === 0 && !error && (
							<div className={s.hint}>No messages {query ? "match this search" : "here"}.</div>
						)}
						{rows?.map((row, i) => (
							<button
								key={row.id}
								type="button"
								aria-pressed={id === row.id}
								className={s.row}
								onClick={() => select(row.id)}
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
									<strong>{row.from || "Unknown sender"}</strong>
									<small>{when(row.date)}</small>
								</span>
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
								select("");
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
								select("");
							}}
						>
							Next
						</button>
					</div>
				</div>
				<article className={s.reader}>
					{id ? (
						<Detail key={id} {...{ held, id, threads }} back={() => select("")} />
					) : (
						<div className={s.hint}>Choose a message to read</div>
					)}
				</article>
			</div>
		</>
	);
}
function Detail({ held, id, threads, back }: { held: Held; id: string; threads: boolean; back: () => void }) {
	const read = held.can.read!;
	const { overlap } = useAction(held);
	const download = useAction(held);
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
			<button type="button" onClick={back}>
				← Back to list
			</button>
			{(error || download.error) && (
				<div className={s.failure} role="alert">
					{error || download.error}
				</div>
			)}
			{!letters && !error && <p>Opening…</p>}
			{letters?.length === 0 && !error && <p>Message no longer available.</p>}
			{letters?.map((m, i) => (
				<section className={s.letter} key={m.id}>
					{!i && <h2>{m.subject || "(No subject)"}</h2>}
					<strong>{m.from}</strong>
					<small>{new Date(m.date * 1000).toLocaleString()}</small>
					<small>To: {m.to}</small>
					{m.cc && <small>Cc: {m.cc}</small>}
					<Body m={m} />
					{m.files.map((f) => (
						<button
							type="button"
							key={f.part}
							disabled={download.pending}
							onClick={async () => {
								const r = await download.run((ctx) => read.download({ id: m.id, part: f.part }, ctx));
								if (r.kind !== "done") return;
								setError(r.value.error);
								if (!r.value.content) return;
								const url = URL.createObjectURL(
									new Blob([new Uint8Array(r.value.content)], { type: "application/octet-stream" }),
								);
								const a = document.createElement("a");
								a.href = url;
								a.download = f.name.replace(/[\\/]/g, "_");
								a.click();
								setTimeout(() => URL.revokeObjectURL(url), 30000);
							}}
						>
							↓ {f.name}
							{f.size > 0 ? ` · ${Math.ceil(f.size / 1024)} KB` : ""}
						</button>
					))}
				</section>
			))}
		</>
	);
}
// Parse in an inert template; copy only plain formatting, never attributes or live sender HTML.
export function safeMarkup(html: string) {
	const template = document.createElement("template");
	template.innerHTML = html;
	const allowed = new Set(
		"p div span b strong i em u s br hr pre code h1 h2 h3 h4 h5 h6 blockquote ul ol li table thead tbody tr td th".split(
			" ",
		),
	);
	const clean = (node: Node, parent: HTMLElement) => {
		for (const child of node.childNodes) {
			if (child.nodeType === 3) {
				parent.append(child.textContent ?? "");
				continue;
			}
			if (!(child.nodeType === 1)) continue;
			const tag = (child as Element).localName;
			if (["style", "script", "head", "svg", "noscript", "iframe", "object"].includes(tag)) continue;
			const next = allowed.has(tag) ? document.createElement(tag) : parent;
			if (next !== parent) parent.append(next);
			clean(child, next);
		}
	};
	const body = document.createElement("div");
	clean(template.content, body);
	return `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'"><style>body{font:15px/1.55 system-ui;overflow-wrap:anywhere;color-scheme:light dark}table{max-width:100%}pre{white-space:pre-wrap}</style>${body.innerHTML}`;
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
