import { bool, defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import {
	ArrowBackIcon,
	EditSquareIcon,
	InboxIcon,
	KeyIcon,
	pageHold,
	plugin,
	RefreshIcon,
	SearchIcon,
	SettingsIcon,
	type ThingViewProps,
	thingPage,
	useAction,
	usePageSlot,
} from "@earendil-works/pi-roam/v1/web";
import { type ReactNode, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useCompose } from "./compose-pane.tsx";
import { MailboxSettings, MicrosoftConnection } from "./connect.tsx";
import { type Folder, Mailbox, MicrosoftApp, Reader, type Row, type Status } from "./contract.ts";
import { DraftGuard } from "./draft-edit.tsx";
import { DraftList, draftFolder, draftResults, useDraftListing } from "./draft-list.tsx";
import { FolderDialog, useFolderActions } from "./folder-actions.tsx";
import { inside } from "./folder-rules.ts";
import { type FolderChoice, FolderControls, FolderList, useFolderSidebar } from "./folders.tsx";
import { GmailConnection } from "./gmail-connect.tsx";
import { ImportView, syncActivity } from "./import-view.tsx";
import { type Layout, LayoutButtons, lastPageOffset, MailSplit, Pager, useScrollPosition } from "./layout.tsx";
import s from "./mail.module.css";
import { useMailDrag } from "./mail-drag.ts";
import { MailIcon, MailTabIcons, useMailTab } from "./mail-icon.tsx";
import { MailLayout, type OpenMessage } from "./mail-layout.tsx";
import { syncStamp, useMailboxStatus } from "./mailbox-status.ts";
import { MessageList, useSelection } from "./message-list.tsx";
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
				keepMounted: true,
				read: ["ready"],
			},
		],
	});
	pageHold(self, MailTabIcons);
	pageHold(self, DraftGuard);
	self.contribute(Translations, messages.translations);
});
type Props = ThingViewProps<typeof Mailbox, ["ready"]>;
export type Held = Props["held"];
export type MailView = Pick<Props, "workspace" | "thing" | "held"> & {
	status: Status | undefined;
	pollError: string | undefined;
};
function MailPage({ held, thing, workspace }: Props) {
	useMailTab(thing);
	if (!held.data.ready || !held.can.read) return null;
	return <Client key={thing} {...{ held, thing, workspace }} />;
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
	const { status, syncing, poll, pollError } = useMailboxStatus(held);
	const [provider, setProvider] = useState("password");
	const read = held.can.read,
		manage = held.can.manage;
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
	const content = (openMessage: OpenMessage, scope: string, autoRead: boolean) => (
		<section className={s.shell}>
			{status && !setup && status.available && read ? (
				<Browser {...{ thing, scope, autoRead, openMessage, held, stamp, toolbar, status, folders, poll }} />
			) : (
				toolbar()
			)}
			{setup && manage && (
				<div className={`${s.form} ${configured ? s.settings : ""}`}>
					<h2>{configured ? "Account settings" : "Connect a mailbox"}</h2>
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
					<MailboxSettings {...{ held, thing, status, folders, poll }} onDone={connected}>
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
												status.user.includes("@")
													? status.user
													: "Display address, if different from username"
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
					</MailboxSettings>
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
	return <MailLayout {...{ held, thing, workspace, status, poll, pollError }}>{content}</MailLayout>;
}
// Preferences follow the mailbox. Working context stays in this page and workspace only.
const mail = plugin("catherder.imap-mailboxes");
const threaded = mail.pageSlot("threaded", { initial: false, stored: { version: 1, schema: bool() } });
const split = mail.pageSlot("split-view", { initial: true, stored: { version: 1, schema: bool() } });
type Place = { chosen?: FolderChoice; query: string; input: string; offset: number; id: string; readerOnly: boolean };
const place = mail.pageSlot<Place>("mail-place", {
	initial: { query: "", input: "", offset: 0, id: "", readerOnly: false },
});

function Browser({
	thing,
	scope,
	autoRead,
	openMessage,
	held,
	stamp,
	status,
	folders: items,
	poll,
	toolbar,
}: Pick<Props, "thing" | "held"> & {
	scope: string;
	autoRead: boolean;
	openMessage: OpenMessage;
	stamp: string;
	status: Status;
	folders: Folder[] | undefined;
	poll: () => Promise<void>;
	toolbar: (folderControl: ReactNode, search: ReactNode) => ReactNode;
}) {
	const [{ chosen, query, input, offset, id, readerOnly }, setPlace] = usePageSlot(place, scope);
	const [threads, toggle] = usePageSlot(threaded, thing);
	const [isSplit, setSplit] = usePageSlot(split, thing);
	const preferred = isSplit ? "split" : "list";
	const layout: Layout = readerOnly ? "reader" : preferred;
	function change(next: Layout) {
		if (next !== "reader" && next !== preferred) setSplit(next === "split");
		setPlace((old) => ({ ...old, readerOnly: next === "reader" }));
	}
	const destination = useRef<HTMLSelectElement>(null);
	const sidebar = useFolderSidebar(thing);
	const compose = useCompose();

	const read = held.can.read!;
	const { overlap } = useAction(held);
	const folders = items ?? [];
	const [listing, setListing] = useState<{ key: string; rows: Row[] }>();
	const [total, setTotal] = useState(0);
	const [error, setError] = useState("");
	const local = useDraftListing(held, thing, status);
	const drafts = held.can.compose ? draftFolder(folders, status.draftFolder) : undefined;
	const virtualDraftCount = items && drafts === null ? local.drafts.length : 0;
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
	const list = useScrollPosition<HTMLElement>(`${scope}:list`, key, folder === null ? local.ready : !!rows);
	const focusRow = useCallback(() => {
		list.current?.querySelector<HTMLButtonElement>('button[tabindex="0"]')?.focus();
	}, [list]);
	const lastReader = useRef(readerOnly);
	useLayoutEffect(() => {
		if (lastReader.current && !readerOnly && id) focusRow();
		lastReader.current = readerOnly;
	}, [readerOnly, id, focusRow]);
	const targets = readerOnly ? (rows?.some((row) => row.id === id) ? [id] : []) : checked;
	const go = useCallback(
		(offset: number, update: Partial<Place> = {}) => {
			clear();
			setPlace((old) => ({ ...old, ...update, offset, id: "", readerOnly: false }));
		},
		[clear, setPlace],
	);
	// A restored folder may have disappeared. Don't mistake a pending draft listing for an empty one.
	useEffect(() => {
		if (!items || !local.ready || local.error) return;
		if (chosen === null && !virtualDraftCount) go(0, { chosen: drafts ?? undefined });
		else if (chosen && items.length && !items.some((f) => f.name === chosen)) go(0, { chosen: undefined });
	}, [items, local.ready, local.error, chosen, virtualDraftCount, drafts, go]);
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
			setPlace((current) =>
				current.chosen === chosen &&
				current.query === query &&
				current.offset === offset &&
				moved.includes(current.id)
					? { ...current, id: "", readerOnly: false }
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
		go(0, { chosen: name });
	};
	const actions = useFolderActions({
		held,
		status,
		thing,
		folders,
		poll,
		relocated: (from, to) => {
			setPlace((old) =>
				old.chosen && inside(old.chosen, from) ? { ...old, chosen: to + old.chosen.slice(from.length) } : old,
			);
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
						go(0, { query: input.trim() });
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
									const input = e.target.value;
									if (input) setPlace((old) => ({ ...old, input }));
									else go(0, { input: "", query: "" });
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
							<section className={s.results} aria-label="Mail results" ref={list} key={key}>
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
										preview={(id) => setPlace((old) => ({ ...old, id }))}
										open={(id) => setPlace((old) => ({ ...old, id, readerOnly: !isSplit }))}
										focusMove={() => destination.current?.focus()}
									/>
								)}
							</section>
							{folder !== null && (!draftView || !showDrafts || !!rows?.length) && (
								<Pager offset={offset} length={error ? undefined : hits?.length} total={total} go={go} />
							)}
						</>
					}
					reader={
						id ? (
							<Detail
								key={id}
								{...{ held, id, threads, poll, openMessage }}
								place={scope}
								back={readerOnly ? () => change(preferred) : undefined}
								autoRead={autoRead && !!organize && layout !== "list" && !actions.busy && !actions.dialog}
							/>
						) : (
							<article className={s.reader}>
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
							</article>
						)
					}
				/>
			</div>
		</>
	);
}
