import { Button, IconButton, Search } from "@earendil-works/elanor-react";
import {
	ArrowBackIcon,
	ChatBubbleIcon,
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
import type { Thread } from "./contract.ts";

function sender(t: Thread) {
	return t.addresses.join(", ") || t.address || "Unknown sender";
}
export function Messages(client: Client) {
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
					<Conversation {...client} thread={thread} key={`${thread.id}:${page}`} offset={page} go={turn} />
				</>
			) : (
				<Inbox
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
function Inbox({
	held,
	manage,
	offset,
	go,
	open,
	start,
}: Client & Page & { open: (t: Thread) => void; start: () => void }) {
	const { data, error, pending } = useLoad(held, (ctx) => manage.threads({ offset }, ctx));
	const [filter, find] = useState("");
	const matches = data
		?.slice(0, 30)
		.filter((t) => `${sender(t)} ${t.snippet}`.toLowerCase().includes(filter.toLowerCase()));
	return (
		<>
			<div className={s.inboxBar}>
				<Search
					aria-label="Filter conversations on this page"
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
			{pending && <RowNote>Loading conversations…</RowNote>}
			{matches && matches.length === 0 && (
				<RowNote>{filter ? "No matches on this page." : "No conversations. Check SMS access in PlainApp."}</RowNote>
			)}
			<div>
				{matches?.map((t) => (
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
			</div>
			{data && <Pager offset={offset} size={30} go={go} more={data.length > 30} />}
		</>
	);
}
function Conversation({ held, manage, thread, offset, go }: Client & Page & { thread: Thread }) {
	const { data, error, pending } = useLoad(held, (ctx) => manage.texts({ id: thread.id, offset }, ctx));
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
