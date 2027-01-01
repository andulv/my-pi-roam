import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import {
	ArrowBackIcon,
	EditSquareIcon,
	InboxIcon,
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
import { ComposeHost, composePart, useCompose } from "./compose-pane.tsx";
import { MicrosoftConnection, OrganizingSettings } from "./connect.tsx";
import { type Folder, Mailbox, MicrosoftApp, Reader, type Row, type Status } from "./contract.ts";
import { DraftGuard, syncStamp, useMailboxStatus } from "./draft-edit.tsx";
import { DraftList, draftFolder, draftResults, useDraftListing } from "./draft-list.tsx";
import { FolderDialog, useFolderActions } from "./folder-actions.tsx";
import { inside } from "./folder-rules.ts";
import { type FolderChoice, FolderControls, FolderList, useFolderSidebar } from "./folders.tsx";
import { GmailConnection } from "./gmail-connect.tsx";
import { ImportView, syncActivity } from "./import-view.tsx";
import { type Layout, LayoutButtons, lastPageOffset, MailSplit, Pager } from "./layout.tsx";
import s from "./mail.module.css";
import { useMailDrag } from "./mail-drag.ts";
import { MailIcon, MailTabIcons, useMailTab } from "./mail-icon.tsx";
import { MessageList, useSelection } from "./message-list.tsx";
import { MessagePane, mailRoute, messagePart, useOpenMessage } from "./message-pane.tsx";
import { messages } from "./messages.ts";
import { NewFolder, Organize, useOrganize } from "./organize-view.tsx";
import { Detail } from "./reader.tsx";
import { Registration } from "./registration.tsx";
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
		views: [
			{
				id: Reader,
				title: messages.message("view"),
				area: "main",
				component: MailPage,
				route: mailRoute,
				read: ["ready"],
			},
		],
	});
	pageHold(self, MailTabIcons);
	pageHold(self, DraftGuard);
	self.contribute(SessionParts, [attachmentPart, messagePart, composePart]);
	self.contribute(Translations, messages.translations);
});
type Props = ThingViewProps<typeof Mailbox, ["ready"], string | undefined>;
export type Held = Props["held"];
function MailPage({ held, thing, workspace, route }: Props) {
	useMailTab(thing);
	if (!held.data.ready) return null;
	if (route.value) return <MessagePane token={route.value} account={{ thing, workspace }} />;
	return (
		<ComposeHost key={thing} {...{ held, thing, workspace }}>
			<AttachmentHost {...{ held, thing, workspace }}>
				<Client held={held} thing={thing} workspace={workspace} />
			</AttachmentHost>
		</ComposeHost>
	);
}
function syncLabel(status?: Status) {
	if (status?.phase) return `${status.phase}…`;
	if (status?.error) return "Sync failed";
	if (!status?.last) return status?.host ? "Not yet synced" : "IMAP";
	const last = new Date(status.last);
	const today = last.toDateString() === new Date().toDateString();
	const time = last.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
	if (!today) return `Synced ${last.toLocaleDateString()} · ${time}`;
	return `Synced ${time} · ${status.minutes ? `Every ${status.minutes} min` : "Manual"}`;
}
function Client({ held, thing, workspace }: Pick<Props, "held" | "thing" | "workspace">) {
	const [provider, setProvider] = useState("password");
	const read = held.can.read,
		manage = held.can.manage;
	const { status, syncing, poll, pollError } = useMailboxStatus(held, thing);
	const [settings, setSettings] = useState(false);
	const [expanded, expand] = useState(false);
	const [folders, setFolders] = useState<Folder[]>();
	const [folderError, setFolderError] = useState("");
	const [error, setError] = useState("");
	const { overlap } = useAction(held);
	const action = useAction(held);
	const changeLabel = syncing ? "Syncing local changes" : "Local changes pending sync";
	useEffect(() => {
		if (!status?.changes.length) expand(false);
	}, [status?.changes.length]);
	const stamp = status?.available
		? JSON.stringify([syncStamp(status), status.revision, status.organizing, status.phase === "Updating"])
		: "";
	useEffect(() => {
		if (!stamp || !read) return;
		let active = true;
		void overlap((ctx) => read.folders({}, ctx)).then((r) => {
			if (!active) return;
			if (r.kind === "failed") {
				setFolderError(r.error);
				setFolders([]);
				return;
			}
			setFolderError(r.value.error);
			setFolders(r.value.folders);
		});
		return () => {
			active = false;
		};
	}, [read, overlap, stamp]);
	const pending = status?.changes.reduce((total, change) => total + change.count, 0) ?? 0;
	const configured = !!status?.host;
	const setup = !!status && (!configured || (settings && !!manage));
	const account = configured ? (status.gmail ? "gmail" : status.microsoft ? "microsoft" : "password") : provider;
	const connected = () => {
		setError("");
		setSettings(false);
		void poll();
	};
	const fail = error || action.error || pollError || folderError || (!status?.phase && status?.error);
	const address = status?.email || (status?.user.includes("@") ? status.user : "Mail");
	const activity = status && syncing && pending ? syncActivity(status) : undefined;
	const sync = activity ? `${activity.stage}…` : syncLabel(status);
	const badge = activity?.badge ?? `${pending} ${syncing ? "syncing" : "pending"}`;
	const changeCount = `${pending} ${pending === 1 ? "change" : "changes"}`;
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
						<small title={status?.error && !status.phase ? `${status.error} · ${details}` : details}>
							{sync}
						</small>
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
					{pending > 0 && (
						<button
							type="button"
							className={s.pending}
							aria-expanded={expanded}
							aria-label={
								syncing
									? `Syncing ${changeCount}${activity?.badge ? ` · ${activity.badge}` : ""}`
									: `${pending} pending ${pending === 1 ? "change" : "changes"}`
							}
							title={activity ? `${activity.stage} · ${activity.timing}` : changeLabel}
							onClick={() => expand(!expanded)}
						>
							{activity?.percent !== undefined ? (
								<>
									<span>{badge} · </span>
									{activity.percent}%
								</>
							) : (
								badge
							)}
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
			{expanded && status && (
				<section aria-label={syncing ? "Syncing changes" : "Pending changes"} className={s.changes}>
					<strong>{changeLabel}</strong>
					{activity?.details}
					<small>{details}</small>
					<ul>
						{status.changes.map(({ action, from, to, count }) => (
							<li key={JSON.stringify([action, from, to])}>
								{action === "read"
									? "Marked read"
									: action === "create_folder"
										? `Created folder: ${to}`
										: `${action === "trash" ? "Trash" : "Move"}: ${from} → ${to}`}{" "}
								× {count}
							</li>
						))}
					</ul>
					{!syncing && (
						<small>
							{status.syncSoon
								? "Sync starts automatically in a moment."
								: status.minutes
									? "These changes will sync with the mail server on the next refresh."
									: manage
										? "Use Refresh to sync these changes with the mail server."
										: "Only an administrator can refresh this mailbox to sync these changes."}
						</small>
					)}
				</section>
			)}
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
				<Browser {...{ thing, workspace, held, stamp, toolbar, status, folders, poll }} />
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
								<option value="gmail">Gmail</option>
							</select>
						</label>
					)}
					{account === "gmail" ? (
						<GmailConnection {...{ held, thing, status }} onDone={connected} />
					) : account === "microsoft" ? (
						<MicrosoftConnection {...{ held, thing, status }} onDone={connected} />
					) : (
						<form
							className={s.fields}
							onChange={() => setError("")}
							onSubmit={async (e) => {
								e.preventDefault();
								const form = e.currentTarget;
								const data = new window.FormData(form);
								const field = (name: string) => String(data.get(name) ?? "").trim();
								const pw = form.elements.namedItem("password") as HTMLInputElement;
								const checking = !!pw.value;
								pw.value = "";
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
									setError(
										r.value.error && checking
											? `${r.value.error} Enter the password again to retry.`
											: r.value.error,
									);
									if (!r.value.error) {
										form.reset();
										setSettings(false);
										await poll();
									}
								}
							}}
						>
							<fieldset className={s.accountFields} disabled={action.pending}>
								<div className={s.inline}>
									<label>
										IMAP server
										<input
											required
											readOnly={configured}
											maxLength={253}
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
										maxLength={320}
										name="user"
										autoComplete="username"
										defaultValue={status.user}
										placeholder="you@example.com"
									/>
								</label>
								<label>
									Email address
									<input
										maxLength={320}
										name="email"
										type="email"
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
										maxLength={1024}
										required={!configured}
										autoComplete="current-password"
										name="password"
										placeholder={configured ? "Leave blank to keep current password" : ""}
									/>
								</label>
								<label>
									Refresh interval in minutes (0 for manual only)
									<input
										name="minutes"
										required
										type="number"
										min="0"
										max="1440"
										defaultValue={status.minutes}
									/>
								</label>
							</fieldset>
							<button type="submit" className={s.primary} disabled={action.pending || !!status.phase}>
								{action.pending ? "Checking account…" : configured ? "Save changes" : "Connect and sync"}
							</button>
						</form>
					)}
					{status.available && (
						<OrganizingSettings
							key={JSON.stringify([status.organizing, status.trashFolder])}
							{...{ held, status, folders }}
							onDone={connected}
						/>
					)}
				</div>
			)}
			{!status && !fail && <div className={s.hint}>Opening mailbox…</div>}
			{status && !configured && !manage && (
				<div className={s.hint}>An administrator needs to connect this mailbox.</div>
			)}
			{status &&
				configured &&
				!setup &&
				!status.available &&
				(status.phase ? (
					<ImportView status={status} />
				) : (
					<div className={s.hint}>
						{status.error
							? "The first sync did not finish. Use Refresh to retry. Mail already downloaded stays on Pi."
							: "Refresh to retrieve messages."}
					</div>
				))}
		</section>
	);
}
function Browser({
	thing,
	workspace,
	held,
	stamp,
	status,
	folders: items,
	poll,
	toolbar,
}: Pick<Props, "thing" | "held" | "workspace"> & {
	stamp: string;
	status: Status;
	folders: Folder[] | undefined;
	poll: () => Promise<void>;
	toolbar: (folderControl: ReactNode, search: ReactNode) => ReactNode;
}) {
	const [{ layout, id }, setReader] = useState<{ layout: Layout; id: string; key: string }>({
		layout: "split",
		id: "",
		key: "",
	});
	const reader = useRef<HTMLElement>(null);
	const list = useRef<HTMLDivElement>(null);
	const previous = useRef<Layout>("split");
	const lastLayout = useRef<Layout>("split");
	function change(next: Layout) {
		if (next === "reader" && layout !== "reader") previous.current = layout;
		setReader((old) => ({ ...old, layout: next }));
	}
	const focusRow = useCallback(() => {
		list.current?.querySelector<HTMLButtonElement>('button[tabindex="0"]')?.focus();
	}, []);
	useLayoutEffect(() => {
		if (layout === "reader") reader.current?.focus();
		else if (lastLayout.current === "reader" && id) focusRow();
		lastLayout.current = layout;
	}, [layout, id, focusRow]);
	const destination = useRef<HTMLSelectElement>(null);
	const sidebar = useFolderSidebar(thing);
	const openMessage = useOpenMessage({ thing, workspace });
	const compose = useCompose();

	const read = held.can.read!;
	const { overlap } = useAction(held);
	const folders = items ?? [];
	const [chosen, pick] = useState<FolderChoice>(),
		[query, search] = useState(""),
		[input, type] = useState("");
	const [threads, toggle] = useState(false),
		[offset, page] = useState(0),
		[listing, setListing] = useState<{ key: string; rows: Row[] }>(),
		[total, setTotal] = useState(0);
	const [error, setError] = useState("");
	const local = useDraftListing(held, thing, status);
	const drafts = held.can.compose ? draftFolder(folders, status.draftFolder) : undefined;
	const virtualDraftCount = items && drafts === null ? local.drafts.length : 0;
	// Fall back to the real folder (or default view) when the local-only entry goes away.
	useEffect(() => {
		if (chosen === null && !virtualDraftCount) pick(drafts ?? undefined);
	}, [chosen, virtualDraftCount, drafts]);
	const folder = chosen === undefined ? items && (items.find((f) => /^inbox$/i.test(f.name))?.name ?? "") : chosen;
	const draftView = folder === drafts && !query;
	const matchDrafts = !threads && (folder === "" || !!query);
	const organize = status.organizing && held.can.organize;
	const from = organize && folder && !threads ? folder : "";
	// Keep the list mounted on background refreshes (scroll, focus, checks),
	// but never offer the previous page's messages as targets on navigation.
	const key = JSON.stringify([folder, query, threads, offset]);
	const hits = listing?.key === key ? listing.rows : undefined;
	const { editable, rows } = useMemo(
		() => draftResults(local.drafts, hits, draftView && !offset, matchDrafts),
		[local.drafts, hits, draftView, offset, matchDrafts],
	);
	const showDrafts = editable.length > 0;
	const selection = useSelection(rows, !!from);
	const { clear, checked } = selection;
	function select(id: string) {
		setReader((old) => ({ ...old, id, key }));
	}
	const readerOnly = layout === "reader";
	const targets = readerOnly ? (rows?.some((row) => row.id === id) ? [id] : []) : checked;
	const go = useCallback(
		(target: number) => {
			setReader(({ layout }) => ({ layout: layout === "reader" ? "list" : layout, id: "", key: "" }));
			clear();
			page(target);
		},
		[clear],
	);
	const edits = useOrganize({
		held,
		status,
		folders,
		from,
		poll,
		onMoved: (moved) => {
			// Don't disturb another folder or unchecked messages if the user
			// continued browsing while the local write was pending.
			setListing((current) =>
				current?.key === key ? { key, rows: current.rows.filter((row) => !moved.includes(row.id)) } : current,
			);
			setReader((current) =>
				current.key === key && moved.includes(current.id)
					? { key, id: "", layout: current.layout === "reader" ? "list" : current.layout }
					: current,
			);
		},
	});
	const drag = useMailDrag(edits.busy || readerOnly ? "" : from, rows, edits.move);
	useEffect(() => {
		setError("");
		if (!stamp || folder === undefined || folder === null) return;
		let active = true;
		void overlap((ctx) => read.list({ folder, query, threads, offset }, ctx)).then((r) => {
			if (!active) return;
			if (r.kind === "failed") {
				setError(r.error);
				setListing(undefined);
				return;
			}
			// Moving the last few messages off a page can remove that page entirely.
			if (!r.value.error && offset > lastPageOffset(r.value.total)) {
				go(lastPageOffset(r.value.total));
				return;
			}
			setError(r.value.error);
			setTotal(r.value.total);
			setListing({ key, rows: r.value.rows });
		});
		return () => {
			active = false;
		};
	}, [folder, query, threads, offset, read, overlap, stamp, go, key]);
	const choose = (name: FolderChoice) => {
		if (name === drafts) local.refresh();
		pick(name);
		go(0);
	};
	const actions = useFolderActions({
		held,
		status,
		thing,
		folders,
		poll,
		relocated: (from, to) => {
			pick((current) => (current && inside(current, from) ? to + current.slice(from.length) : current));
		},
	});
	const folderList = {
		actions,
		drag,
		folder,
		folders,
		virtualDraftCount,
		choose,
		newFolder: organize ? <NewFolder {...{ held, status, poll }} reveal={actions.reveal} /> : null,
	};
	return (
		<>
			{toolbar(
				<FolderControls {...folderList} sidebar={sidebar} />,
				<form
					className={s.search}
					onSubmit={(e) => {
						e.preventDefault();
						search(input.trim());
						go(0);
					}}
				>
					<LayoutButtons layout={layout} change={change} selected={!!id} />
					<div className={s.mailSearch}>
						{compose && (
							<button
								type="button"
								className={s.newMail}
								title="New mail"
								aria-label="New mail"
								onClick={() => compose("new")}
							>
								<EditSquareIcon />
								<span>New mail</span>
							</button>
						)}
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
										go(0);
									}
								}}
							/>
							<button type="submit" title="Search" aria-label="Search" className={s.icon}>
								<SearchIcon />
							</button>
						</div>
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
										go(0);
									}}
								>
									{label}
								</button>
							);
						})}
					</fieldset>
				</form>,
			)}
			{actions.dialog && <FolderDialog key={actions.dialog.mode} dialog={actions.dialog} actions={actions} />}
			{!actions.dialog && actions.error && (
				<div role="alert" className={s.failure}>
					{actions.error}{" "}
					<button type="button" onClick={() => actions.fail("")}>
						Dismiss
					</button>
				</div>
			)}
			<div ref={actions.drag.badge} className={s.dragBadge} aria-hidden="true" />
			{openMessage.error && (
				<div role="alert" className={s.failure}>
					{openMessage.error}
				</div>
			)}
			<div ref={drag.badge} className={s.dragBadge} aria-hidden="true" />
			{local.error && (
				<div role="alert" className={s.failure}>
					Drafts saved on Pi: {local.error}{" "}
					<button type="button" onClick={local.refresh}>
						Retry
					</button>
				</div>
			)}
			{error && (
				<div role="alert" className={s.failure}>
					{error}
				</div>
			)}
			<div
				className={s.panes}
				ref={sidebar.ref}
				data-docked={sidebar.docked}
				style={sidebar.style}
				data-dragging={sidebar.dragging}
			>
				{sidebar.docked && (
					<>
						<FolderList {...folderList} id={sidebar.id} />
						{sidebar.divider}
					</>
				)}
				{organize && folder !== null && (
					<div className={s.actions}>
						<Organize
							{...{ edits, readerOnly, selection, destination }}
							manage={!!held.can.manage}
							messages={rows ? targets : []}
							count={rows?.length ?? 0}
							dragHint={actions.pending ? "Updating folders…" : actions.hint || drag.hint}
							onBack={focusRow}
						/>
					</div>
				)}
				<MailSplit
					thing={thing}
					layout={layout}
					selected={!!id}
					list={
						<>
							<div className={s.results} ref={list} key={key}>
								{showDrafts && <DraftList drafts={editable} open={local.open} status={status} />}
								{showDrafts && !!rows?.length && <div className={s.draftHeading}>Mailbox messages</div>}
								{folder === null && query && (
									<div className={s.hint}>Mail search doesn’t include drafts saved on Pi.</div>
								)}
								{folder !== null && !rows && !error && <div className={s.hint}>Searching…</div>}
								{!showDrafts && rows?.length === 0 && !error && (
									<div className={s.hint}>No messages {query ? "match this search" : "here"}.</div>
								)}
								{rows && (
									<MessageList
										{...{ rows, id, drag, openMessage, threads }}
										listOnly={layout === "list"}
										selection={from ? selection : undefined}
										preview={select}
										open={(id) => {
											select(id);
											if (layout === "list") change("reader");
										}}
										focusMove={() => destination.current?.focus()}
									/>
								)}
							</div>
							{folder !== null && (!draftView || !showDrafts || !!rows?.length) && (
								<Pager offset={offset} length={error ? undefined : hits?.length} total={total} go={go} />
							)}
						</>
					}
					reader={
						<article
							className={s.reader}
							key={id}
							ref={reader}
							tabIndex={-1}
							onKeyDown={(e) => {
								if (
									readerOnly &&
									e.key === "Escape" &&
									!e.defaultPrevented &&
									e.currentTarget.contains(e.target as Node) &&
									!(e.target as Element).closest("[contenteditable],input")
								) {
									e.preventDefault();
									e.stopPropagation();
									change(previous.current);
								}
							}}
						>
							{id ? (
								<Detail
									{...{ held, id, threads, poll, openMessage }}
									autoRead={
										!!organize && layout !== "list" && !status.phase && !actions.busy && !actions.dialog
									}
								/>
							) : (
								<div className={s.emptyReader}>
									<InboxIcon />
									{checked.length ? (
										<>
											<strong>
												{checked.length} {checked.length === 1 ? "message" : "messages"} selected
											</strong>
											<small>Drag to a folder or choose a destination above.</small>
										</>
									) : (
										<>
											<strong>
												{showDrafts && !rows?.length
													? "Choose a draft to edit"
													: "Choose a message to read"}
											</strong>
											{rows?.length ? (
												<small>Use ↑ and ↓ to browse{from && " · Space to select"}</small>
											) : null}
										</>
									)}
								</div>
							)}
						</article>
					}
				/>
			</div>
		</>
	);
}
