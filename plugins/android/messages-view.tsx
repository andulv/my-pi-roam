// Plain Desktop MessagesSidebar, MessagesSidebar2 and MessageListItem. See PLAIN-DESKTOP-LICENSE.md.
import { ArchiveIcon } from "@earendil-works/elanor-icons-react/archive";
import { InboxIcon } from "@earendil-works/elanor-icons-react/inbox";
import { SendIcon } from "@earendil-works/elanor-icons-react/send";
import { Button, Search, SegmentedControl } from "@earendil-works/elanor-react";
import {
	ChatBubbleIcon,
	DeleteIcon,
	DraftIcon,
	EditSquareIcon,
	ErrorLine,
	FolderIcon,
	RowNote,
} from "@earendil-works/pi-roam/v1/web";
import { type ReactNode, useMemo, useState } from "react";
import s from "./android.module.css";
import { Pager, Time } from "./browse.tsx";
import { type Client, useLoad } from "./client.ts";
import { Composer } from "./compose.tsx";
import type { SmsBox, Thread } from "./contract.ts";
import { Conversation, sender } from "./conversation.tsx";
import { Loading } from "./message-loading.tsx";
import { messagePages, type Reader } from "./message-pages.ts";
import m from "./messages.module.css";

const folders = {
	INBOX: ["Inbox", InboxIcon],
	SENT: ["Sent", SendIcon],
	DRAFT: ["Drafts", DraftIcon],
	ARCHIVED: ["Archived", ArchiveIcon],
	TRASH: ["Trash", DeleteIcon],
} as const;
type Folder = SmsBox | "ARCHIVED";
type Source = Folder | "ALL";
export function Messages({ revision, reload, ...client }: Client & { revision: number; reload: ReactNode }) {
	const [boxes, toggle] = useState(false);
	const [box, choose] = useState<Folder>("INBOX");
	const [thread, select] = useState<Thread>();
	const [to, write] = useState<string>();
	const [receipt, notify] = useState("");
	const source = boxes ? box : "ALL";
	const [sent, submitted] = useState(0);
	const pages = useMemo(() => messagePages(client.manage, revision + sent), [client.manage, revision, sent]);
	if (to !== undefined)
		return (
			<div className={m.write}>
				<Composer
					{...client}
					initial={to}
					close={(message) => {
						if (message) submitted((n) => n + 1);
						write(undefined);
						notify(message);
					}}
				/>
			</div>
		);
	return (
		<section className={m.page}>
			<header className={m.bar}>
				<h2 className={s.viewTitle}>
					<ChatBubbleIcon size={26} /> Messages
				</h2>
				<SegmentedControl.Root
					className={m.switcher}
					aria-label="Message view"
					value={[boxes ? "folders" : "conversations"]}
					onValueChange={([mode]) => {
						if (mode) {
							notify("");
							toggle(mode === "folders");
							select(undefined);
						}
					}}
				>
					<SegmentedControl.Item value="conversations">
						<ChatBubbleIcon size={17} /> Conversations
					</SegmentedControl.Item>
					<SegmentedControl.Item value="folders">
						<FolderIcon size={17} /> Folders
					</SegmentedControl.Item>
				</SegmentedControl.Root>
				<Button onClick={() => write("")}>
					<EditSquareIcon size={18} />
					New SMS
				</Button>
				{reload}
			</header>
			{boxes && (
				<nav className={m.folders} aria-label="Message folders">
					{(Object.keys(folders) as Folder[]).map((key) => {
						const [label, Icon] = folders[key];
						return (
							<button
								key={key}
								type="button"
								aria-current={key === box ? "page" : undefined}
								onClick={() => {
									notify("");
									select(undefined);
									choose(key);
								}}
							>
								<Icon size={18} />
								{label}
							</button>
						);
					})}
				</nav>
			)}
			{receipt && <output>{receipt}</output>}
			<div className={m.panes} data-split={!!thread}>
				<Directory
					held={client.held}
					manage={pages}
					key={source}
					source={source}
					selected={thread?.id}
					open={(t) => {
						notify("");
						select(t);
					}}
				/>
				{thread && (
					<Conversation
						held={client.held}
						manage={pages}
						key={`${source}:${thread.id}:${pages.revision}`}
						thread={thread}
						archived={source === "ARCHIVED"}
						back={() => select(undefined)}
						reply={write}
					/>
				)}
			</div>
		</section>
	);
}
type DirectoryProps = Reader & { source: Source; selected: string | undefined; open: (thread: Thread) => void };
function Directory(props: DirectoryProps) {
	const [offset, go] = useState(0);
	const [filter, find] = useState("");
	return (
		<section className={m.directory} aria-label={props.source === "ALL" ? "Conversations" : folders[props.source][0]}>
			<Search
				aria-label="Filter this page by sender or text"
				value={filter}
				onValueChange={find}
				placeholder="Filter this page"
			/>
			<Results
				{...props}
				key={`${props.manage.revision}:${offset}`}
				offset={offset}
				go={go}
				filter={filter.trim().toLowerCase()}
			/>
		</section>
	);
}
function Results({
	source,
	held,
	manage,
	selected,
	open,
	offset,
	go,
	filter,
}: DirectoryProps & { offset: number; go: (value: number) => void; filter: string }) {
	const { data, error } = useLoad(held, async (ctx) => {
		if (source === "ALL" || source === "ARCHIVED")
			return { threads: await manage.threads({ offset, archived: source === "ARCHIVED" }, ctx) };
		return { page: await manage.smsPage({ box: source, offset }, ctx) };
	});
	const [label, Icon] = source === "ALL" ? (["conversations", ChatBubbleIcon] as const) : folders[source];
	if (!data) return error ? <ErrorLine text={error} /> : <Loading label={`Loading ${label}`} />;
	const matches = (text: string) => text.toLowerCase().includes(filter);
	const threads = data.threads?.slice(0, 30).filter((t) => matches(`${sender(t)} ${t.snippet}`));
	const messages = data.page?.items.filter((item) => matches(`${item.address} ${item.body}`));

	return (
		<>
			{data.page && (
				<RowNote>
					{label} · {data.page.total.toLocaleString()} {data.page.total === 1 ? "message" : "messages"}
				</RowNote>
			)}
			<div className={m.scroller}>
				{!threads?.length && !messages?.length && (
					<RowNote>
						{filter
							? "No matches on this page."
							: source === "ALL"
								? "No conversations. Check SMS access in PlainApp."
								: `No messages in ${label}.`}
					</RowNote>
				)}
				{threads?.map((t) => (
					<button
						type="button"
						key={t.id}
						aria-current={selected === t.id ? "true" : undefined}
						className={m.thread}
						onClick={() => open(t)}
					>
						<ChatBubbleIcon className={s.mark} />
						<span className={m.summary}>
							<span className={m.title}>
								{!t.read && <span className={m.unread}>Unread</span>}
								<span className={s.snippet} title={sender(t)}>
									{sender(t)}
								</span>
								<span className={m.count} title="Messages in conversation">
									{t.messageCount.toLocaleString()}
								</span>
								<Stamp date={new Date(t.lastMessageAt)} />
							</span>
							<span className={s.snippet}>{t.snippet || "—"}</span>
						</span>
					</button>
				))}
				{messages?.map((item) => {
					const body = item.body || (item.isMms ? "MMS attachment" : "—");
					return (
						<details className={s.entry} key={item.id}>
							<summary className={s.row}>
								<Icon className={s.mark} />
								<span>
									{item.address || (item.type === "DRAFT" ? "No recipient" : "Unknown address")}
									{source === "TRASH" && ` · ${item.type.toLowerCase()}`}
									{item.isMms ? " · MMS" : ""}
									<small className={s.snippet}>{body}</small>
								</span>
								<Time value={item.sentAt} />
							</summary>
							<div className={s.note} dir="auto">
								{body}
							</div>
						</details>
					);
				})}
				<Pager
					offset={offset}
					size={30}
					go={go}
					more={data.threads ? data.threads.length > 30 : offset + 30 < data.page.total}
				/>
			</div>
		</>
	);
}
function Stamp({ date }: { date: Date }) {
	const now = new Date();
	return (
		<time title={date.toLocaleString()}>
			{date.toDateString() === now.toDateString()
				? date.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })
				: date.toLocaleDateString(undefined, {
						day: "numeric",
						month: "short",
						year: date.getFullYear() === now.getFullYear() ? undefined : "numeric",
					})}
		</time>
	);
}
