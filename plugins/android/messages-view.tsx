import { Button, Input } from "@earendil-works/elanor-react";
import { ArrowBackIcon, ChatBubbleIcon, ErrorLine, RowNote } from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import s from "./android.module.css";
import { type Client, useLoad } from "./client.ts";
import type { Thread } from "./contract.ts";
import { Pager } from "./files-view.tsx";

function sender(t: Thread) {
	return t.addresses.join(", ") || t.address || "Unknown sender";
}
export function Messages(client: Client) {
	const [thread, select] = useState<Thread>();
	const [offset, go] = useState(0);
	const [page, turn] = useState(0);
	return (
		<>
			<div className={s.line}>
				{thread ? (
					<Button hierarchy="tertiary" onClick={() => select(undefined)}>
						<ArrowBackIcon /> Conversations
					</Button>
				) : (
					<h3>Messages</h3>
				)}
			</div>
			{thread ? (
				<>
					<strong>{sender(thread)}</strong>
					<Conversation {...client} thread={thread} key={`${thread.id}:${page}`} offset={page} go={turn} />
				</>
			) : (
				<Inbox
					{...client}
					key={offset}
					offset={offset}
					go={go}
					open={(t) => {
						turn(0);
						select(t);
					}}
				/>
			)}
		</>
	);
}
type Page = { offset: number; go: (n: number) => void };
function Inbox({ held, manage, offset, go, open }: Client & Page & { open: (t: Thread) => void }) {
	const { data, error, pending } = useLoad(held, (ctx) => manage.threads({ offset }, ctx));
	const [filter, find] = useState("");
	return (
		<>
			<ErrorLine text={error} />
			{pending && <RowNote>Loading conversations…</RowNote>}
			{data && (
				<>
					<Input
						aria-label="Filter this page"
						value={filter}
						onValueChange={find}
						placeholder="Filter this page by sender or snippet"
					/>
					{!data.length && <RowNote>No conversations. Check SMS access in PlainApp.</RowNote>}
					<div>
						{data
							.slice(0, 30)
							.filter((t) => `${sender(t)} ${t.snippet}`.toLowerCase().includes(filter.toLowerCase()))
							.map((t) => (
								<button type="button" key={t.id} className={s.row} onClick={() => open(t)}>
									<ChatBubbleIcon />
									<span>
										{t.read ? sender(t) : <strong>● {sender(t)}</strong>} · {t.messageCount}
										<small className={s.snippet}>{t.snippet}</small>
									</span>
									<small>{new Date(t.lastMessageAt).toLocaleDateString()}</small>
								</button>
							))}
					</div>
					<Pager offset={offset} size={30} go={go} more={data.length > 30} />
				</>
			)}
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
							<small>
								{m.type === "INBOX" ? m.address : m.type === "SENT" ? "You" : m.type}
								{m.isMms ? " · MMS" : ""} · {new Date(m.sentAt).toLocaleString()}
							</small>
							<div dir="auto">{m.body || (m.isMms ? "MMS attachment" : "—")}</div>
						</article>
					))}
				</>
			)}
		</>
	);
}
