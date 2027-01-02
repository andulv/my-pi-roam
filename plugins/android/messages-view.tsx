import { ArchiveIcon } from "@earendil-works/elanor-icons-react/archive";
import { InboxIcon } from "@earendil-works/elanor-icons-react/inbox";
import { SendIcon } from "@earendil-works/elanor-icons-react/send";
import { Button, IconButton, Search } from "@earendil-works/elanor-react";
import {
	ArrowBackIcon,
	ChatBubbleIcon,
	DeleteIcon,
	DraftIcon,
	EditSquareIcon,
	ErrorLine,
	ReplyIcon,
	RowNote,
} from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import s from "./android.module.css";
import { Pager, Time } from "./browse.tsx";
import { type Client, useLoad } from "./client.ts";
import { Composer } from "./compose.tsx";
import { phoneNumber } from "./connection.ts";
import type { SmsBox, Thread } from "./contract.ts";

function sender(t: Thread) {
	return t.addresses.join(", ") || t.address || "Unknown sender";
}
// Plain Desktop MessagesSidebar: conversations for All and Archived, messages for the boxes.
const folders = {
	ALL: ["All", ChatBubbleIcon],
	INBOX: ["Inbox", InboxIcon],
	SENT: ["Sent", SendIcon],
	DRAFT: ["Drafts", DraftIcon],
	ARCHIVED: ["Archived", ArchiveIcon],
	TRASH: ["Trash", DeleteIcon],
} as const;
type Folder = SmsBox | "ALL" | "ARCHIVED";
export function Messages({ revision, ...client }: Client & { revision: number }) {
	const [folder, choose] = useState<Folder>("ALL");
	return <FolderView {...client} key={`${folder}:${revision}`} folder={folder} choose={choose} />;
}
function FolderView({ folder, choose, ...client }: Client & { folder: Folder; choose: (f: Folder) => void }) {
	const [writing, compose] = useState(false);
	const [notice, notify] = useState("");
	const [thread, select] = useState<Thread>();
	const [offset, go] = useState(0);
	const [page, turn] = useState(0);
	const number = thread && thread.addresses.length <= 1 ? phoneNumber(sender(thread)) : "";
	if (writing)
		return (
			<Composer
				{...client}
				initial={number}
				close={(message) => {
					compose(false);
					notify(message);
					turn(0);
				}}
			/>
		);
	function start() {
		notify("");
		compose(true);
	}
	return (
		<>
			<nav aria-label="Message folders" className={s.folders}>
				{(Object.keys(folders) as Folder[]).map((key) => {
					const [label, Icon] = folders[key];
					return (
						<button
							key={key}
							type="button"
							aria-current={key === folder ? "page" : undefined}
							onClick={() => {
								if (key === folder) select(undefined);
								else choose(key);
							}}
						>
							<Icon size={18} />
							{label}
						</button>
					);
				})}
			</nav>
			{notice && <output>{notice}</output>}
			{thread ? (
				<>
					<div className={s.folderBar}>
						<IconButton
							hierarchy="tertiary"
							aria-label="Back to conversations"
							title="Back to conversations"
							onClick={() => {
								notify("");
								select(undefined);
							}}
						>
							<ArrowBackIcon />
						</IconButton>
						<h3>{sender(thread)}</h3>
						{number && (
							<Button onClick={start}>
								<ReplyIcon size={18} /> Reply
							</Button>
						)}
					</div>
					<Conversation
						{...client}
						archived={folder === "ARCHIVED"}
						thread={thread}
						key={`${thread.id}:${page}`}
						offset={page}
						go={turn}
					/>
				</>
			) : (
				<List
					folder={folder}
					{...client}
					key={offset}
					offset={offset}
					go={go}
					start={start}
					open={(t) => {
						notify("");
						turn(0);
						select(t);
					}}
				/>
			)}
		</>
	);
}
type Page = { offset: number; go: (n: number) => void };
function List({
	folder,
	held,
	manage,
	offset,
	go,
	open,
	start,
}: Client & Page & { folder: Folder; open: (t: Thread) => void; start: () => void }) {
	const { data, error, pending } = useLoad(held, async (ctx) => {
		if (folder === "ALL" || folder === "ARCHIVED")
			return { threads: await manage.threads({ offset, archived: folder === "ARCHIVED" }, ctx) };
		return { page: await manage.smsPage({ box: folder, offset }, ctx) };
	});
	const [filter, find] = useState("");
	const matches = (text: string) => text.toLowerCase().includes(filter.toLowerCase());
	const threads = data?.threads?.slice(0, 30).filter((t) => matches(`${sender(t)} ${t.snippet}`));
	const messages = data?.page?.items.filter((m) => matches(`${m.address} ${m.body}`));
	const [label, Icon] = folders[folder];
	return (
		<>
			<div className={s.inboxBar}>
				<Search
					aria-label="Filter this page by sender or text"
					value={filter}
					onValueChange={find}
					placeholder="Filter this page"
				/>
				<Button onClick={start}>
					<EditSquareIcon size={18} />
					New SMS
				</Button>
			</div>
			<ErrorLine text={error} />
			{pending && <RowNote>Loading messages…</RowNote>}
			{data?.page && (
				<RowNote>
					{label} · {data.page.total.toLocaleString()} {data.page.total === 1 ? "message" : "messages"}
				</RowNote>
			)}
			{data && !threads?.length && !messages?.length && (
				<RowNote>
					{filter
						? "No matches on this page."
						: folder === "ALL"
							? "No conversations. Check SMS access in PlainApp."
							: `No messages in ${label}.`}
				</RowNote>
			)}
			<div>
				{threads?.map((t) => (
					<button type="button" key={t.id} className={s.row} onClick={() => open(t)}>
						<ChatBubbleIcon className={s.mark} />
						<span>
							<span className={s.sender}>
								{t.read ? (
									sender(t)
								) : (
									<strong>
										<span className={s.unread}>Unread</span>
										{sender(t)}
									</strong>
								)}{" "}
								<span title="Messages in conversation">{t.messageCount.toLocaleString()}</span>
							</span>
							<small className={s.snippet}>{t.snippet}</small>
						</span>
						<Time value={t.lastMessageAt} />
					</button>
				))}
				{messages?.map((m) => {
					const body = m.body || (m.isMms ? "MMS attachment" : "—");
					return (
						<details className={s.entry} key={m.id}>
							<summary className={s.row}>
								<Icon className={s.mark} />
								<span>
									{m.address || (m.type === "DRAFT" ? "No recipient" : "Unknown address")}
									{folder === "TRASH" && ` · ${m.type.toLowerCase()}`}
									{m.isMms ? " · MMS" : ""}
									<small className={s.snippet}>{body}</small>
								</span>
								<Time value={m.sentAt} />
							</summary>
							<div className={s.note} dir="auto">
								{body}
							</div>
						</details>
					);
				})}
			</div>
			{data && (
				<Pager
					offset={offset}
					size={30}
					go={go}
					more={data.threads ? data.threads.length > 30 : offset + 30 < data.page.total}
				/>
			)}
		</>
	);
}
function Conversation({
	held,
	manage,
	thread,
	offset,
	go,
	archived,
}: Client & Page & { thread: Thread; archived: boolean }) {
	const { data, error, pending } = useLoad(held, (ctx) => manage.texts({ id: thread.id, offset, archived }, ctx));
	return (
		<>
			<ErrorLine text={error} />
			{pending && <RowNote>Loading thread…</RowNote>}
			{data && (
				<>
					<div className={s.line}>
						<RowNote>Newest first</RowNote>
						<div className={s.nav}>
							{offset > 0 && (
								<Button hierarchy="secondary" onClick={() => go(offset - 30)}>
									Newer
								</Button>
							)}
							{data.length === 30 && (
								<Button hierarchy="secondary" onClick={() => go(offset + 30)}>
									Older
								</Button>
							)}
						</div>
					</div>
					{data.length === 0 && <RowNote>No more messages</RowNote>}
					{data.map((m) => (
						<article key={m.id} className={m.type === "INBOX" ? s.incoming : s.outgoing}>
							<div dir="auto">{m.body || (m.isMms ? "MMS attachment" : "—")}</div>
							<small>
								{m.type === "INBOX" ? m.address : m.type === "SENT" ? "You" : m.type}
								{m.isMms ? " · MMS" : ""} · <Time value={m.sentAt} />
							</small>
						</article>
					))}
				</>
			)}
		</>
	);
}
