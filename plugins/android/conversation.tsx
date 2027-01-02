// Adapted from Plain Desktop MessageChatList, MessageChatHeader and MessageChatBubble.
import { ArrowDownwardIcon } from "@earendil-works/elanor-icons-react/arrow-downward";
import { Button, IconButton } from "@earendil-works/elanor-react";
import { ArrowBackIcon, ErrorLine, ReplyIcon, RowNote, useAction } from "@earendil-works/pi-roam/v1/web";
import { Fragment, useEffect, useLayoutEffect, useRef, useState } from "react";
import { phoneNumber } from "./connection.ts";
import type { Thread } from "./contract.ts";
import { type Names, type Person, sender } from "./correspondents.ts";
import { Loading } from "./message-loading.tsx";
import type { Reader } from "./message-pages.ts";
import m from "./messages.module.css";

type Messages = Awaited<ReturnType<Reader["manage"]["texts"]>>;
function dateLabel(date: Date) {
	const today = new Date();
	if (date.toDateString() === today.toDateString()) return "Today";
	today.setDate(today.getDate() - 1);
	if (date.toDateString() === today.toDateString()) return "Yesterday";
	return date.toLocaleDateString(undefined, { dateStyle: "medium" });
}
export function Conversation({
	held,
	manage,
	thread,
	archived,
	open,
	person,
	names,
	reply,
}: Reader & {
	thread: Thread;
	archived: boolean;
	open: (id: string) => void;
	person: Person;
	names: Names;
	reply: (number: string) => void;
}) {
	const number = thread.addresses.length <= 1 ? phoneNumber(sender(thread)) : "";
	const [items, set] = useState<Messages>([]);
	const [loaded, ready] = useState(false);
	const [more, older] = useState(false);
	const [away, jump] = useState(false);
	const { run, pending, error } = useAction(held);
	const scroll = useRef<HTMLDivElement>(null);
	const distance = useRef(0);
	// The parent keys the chat by thread and refresh. Page backwards from the newest 30.
	const [load] = useState(() => async (offset: number) => {
		const result = await run((ctx) => manage.texts({ id: thread.id, offset, archived }, ctx));
		if (result.kind !== "done") return;
		ready(true);
		const el = scroll.current;
		distance.current = offset && el ? el.scrollHeight - el.scrollTop : 0;
		const page = result.value.slice(0, 30).reverse();
		older(result.value.length > 30);
		set((prev) => [...new Map([...page, ...prev].map((item) => [item.id, item])).values()]);
	});
	useEffect(() => {
		void load(0);
	}, [load]);
	// Start at the latest message. Prepending history keeps the current text in place.
	useLayoutEffect(() => {
		const el = scroll.current;
		if (el && items.length) el.scrollTop = el.scrollHeight - distance.current;
	}, [items]);
	return (
		<section className={m.chat} aria-label={`Conversation with ${person.name}`}>
			<header>
				<IconButton
					hierarchy="tertiary"
					aria-label="Back to conversations"
					title="Back to conversations"
					onClick={() => open("")}
				>
					<ArrowBackIcon />
				</IconButton>
				<div className={m.identity}>
					<h3>
						{person.name} <Count value={thread.messageCount} />
					</h3>
					{person.threads.length > 1 ? (
						<select aria-label="Conversation number" value={thread.id} onChange={(e) => open(e.target.value)}>
							{person.threads.map((t) => (
								<option key={t.id} value={t.id}>
									{sender(t)}
								</option>
							))}
						</select>
					) : (
						person.name !== sender(thread) && <span>{sender(thread)}</span>
					)}
				</div>
				{number && (
					<Button onClick={() => reply(number)}>
						<ReplyIcon size={18} />
						Reply
					</Button>
				)}
			</header>
			<div
				className={m.timeline}
				ref={scroll}
				onScroll={({ currentTarget: el }) => jump(el.scrollHeight - el.scrollTop - el.clientHeight > 180)}
			>
				<ErrorLine text={error} />
				{!error && !loaded && <Loading label="Loading conversation" />}
				{loaded && pending && <Loading label="Loading older messages" />}
				{!pending && (more || error) && (
					<Button hierarchy="tertiary" onClick={() => void load(items.length)}>
						{error ? "Retry" : "Load older messages"}
					</Button>
				)}
				{loaded && !items.length && !error && <RowNote>No messages in this conversation.</RowNote>}
				{items.map((item, i) => {
					const when = new Date(item.sentAt);
					const divider = !i || when.toDateString() !== new Date(items[i - 1].sentAt).toDateString();
					const incoming = item.type === "INBOX";
					return (
						<Fragment key={item.id}>
							{divider && <div className={m.day}>{dateLabel(when)}</div>}
							<article className={incoming ? m.incoming : m.outgoing}>
								<div dir="auto">{item.body || (item.isMms ? "MMS attachment" : "—")}</div>
								<small>
									{incoming
										? thread.addresses.length > 1
											? `${names.get(phoneNumber(item.address))?.name || item.address} · `
											: ""
										: item.type === "SENT"
											? "You · "
											: `${item.type} · `}
									{item.isMms ? "MMS · " : ""}
									<time title={when.toLocaleString()}>
										{when.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}
									</time>
								</small>
							</article>
						</Fragment>
					);
				})}
			</div>
			{away && (
				<div className={m.latest}>
					<Button
						density="compact"
						onClick={() => {
							const el = scroll.current;
							if (el) el.scrollTop = el.scrollHeight;
						}}
					>
						<ArrowDownwardIcon size={16} />
						Latest
					</Button>
				</div>
			)}
		</section>
	);
}

export function Count({ value }: { value: number }) {
	return (
		<span className={m.count} title={`${value.toLocaleString()} ${value === 1 ? "message" : "messages"}`}>
			{value.toLocaleString()}
		</span>
	);
}
