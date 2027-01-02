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
import { Chats, type Place } from "./chats.tsx";
import { type Client, useLoad } from "./client.ts";
import { Composer } from "./compose.tsx";
import type { SmsBox } from "./contract.ts";
import { contactIndex } from "./correspondents.ts";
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

export function Messages({ revision, reload, ...client }: Client & { revision: number; reload: ReactNode }) {
	const [boxes, toggle] = useState(false);
	const [box, choose] = useState<Folder>("INBOX");
	const [place, move] = useState<Place>({ offset: 0 });
	const contacts = useLoad(client.held, (ctx) => client.manage.smsContacts({}, ctx));
	const names = useMemo(() => contactIndex(contacts.data ?? []), [contacts.data]);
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
							move({ offset: 0 });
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
									choose(key);
									move({ offset: 0 });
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
			{source === "ALL" || source === "ARCHIVED" ? (
				<Chats
					key={`${source}:${pages.revision}:${place.offset}`}
					held={client.held}
					manage={pages}
					names={names}
					unavailable={!!contacts.error}
					archived={source === "ARCHIVED"}
					place={place}
					move={(p) => {
						notify("");
						move(p);
					}}
					reply={write}
				/>
			) : (
				<div className={m.panes}>
					<Directory held={client.held} manage={pages} key={source} source={source} />
				</div>
			)}
		</section>
	);
}
type DirectoryProps = Reader & { source: SmsBox };
function Directory(props: DirectoryProps) {
	const [offset, go] = useState(0);
	const [filter, find] = useState("");
	return (
		<section className={m.directory} aria-label={folders[props.source][0]}>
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
	offset,
	go,
	filter,
}: DirectoryProps & { offset: number; go: (value: number) => void; filter: string }) {
	const { data: page, error } = useLoad(held, (ctx) => manage.smsPage({ box: source, offset }, ctx));
	const [label, Icon] = folders[source];
	if (!page) return error ? <ErrorLine text={error} /> : <Loading label={`Loading ${label}`} />;
	const matches = (text: string) => text.toLowerCase().includes(filter);
	const messages = page.items.filter((item) => matches(`${item.address} ${item.body}`));
	return (
		<>
			<RowNote>
				{label} · {page.total.toLocaleString()} {page.total === 1 ? "message" : "messages"}
			</RowNote>
			<div className={m.scroller}>
				{!messages.length && <RowNote>{filter ? "No matches on this page." : `No messages in ${label}.`}</RowNote>}
				{messages.map((item) => {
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
				<Pager offset={offset} size={30} go={go} more={offset + 30 < page.total} />
			</div>
		</>
	);
}
