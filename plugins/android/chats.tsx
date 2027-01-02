// Correspondent picker and active conversation, adapted from Plain Desktop MessagesSidebar and MessageChatHeader.
import { GroupIcon } from "@earendil-works/elanor-icons-react/group";
import { Search } from "@earendil-works/elanor-react";
import { ErrorLine, PersonIcon, RowNote } from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import s from "./android.module.css";
import { Pager, Time } from "./browse.tsx";
import { useLoad } from "./client.ts";
import { phoneNumber } from "./connection.ts";
import { chatPageSize, type Thread } from "./contract.ts";
import { Conversation, Count } from "./conversation.tsx";
import { type Names, people, sender } from "./correspondents.ts";
import { Loading } from "./message-loading.tsx";
import type { Reader } from "./message-pages.ts";
import m from "./messages.module.css";

export type Place = { offset: number; id?: string };
type Props = Reader & {
	archived: boolean;
	names: Names;
	unavailable: boolean;
	place: Place;
	move: (place: Place) => void;
	reply: (number: string) => void;
};
export function Chats(props: Props) {
	const {
		held,
		manage,
		archived,
		place: { offset },
	} = props;
	const { data, error } = useLoad(held, (ctx) => manage.threads({ archived, offset }, ctx));
	if (!data)
		return error ? (
			<ErrorLine text={error} />
		) : (
			<Loading label={archived ? "Loading archived chats" : "Loading conversations"} />
		);
	if (!data.length && !offset)
		return <RowNote>{archived ? "No archived chats." : "No conversations. Check SMS access in PlainApp."}</RowNote>;
	return <Cards {...props} threads={data.slice(0, chatPageSize)} more={data.length > chatPageSize} />;
}
function Cards({
	threads,
	more,
	held,
	manage,
	archived,
	names,
	unavailable,
	place,
	move,
	reply,
}: Props & { threads: Thread[]; more: boolean }) {
	const { offset, id } = place;
	const [filter, find] = useState("");
	const { data, error } = useLoad(held, (ctx) =>
		threads.length ? manage.recentTexts({ ids: threads.map((t) => t.id), archived }, ctx) : Promise.resolve([]),
	);
	const groups = people(threads, names).map((g) => ({ ...g, last: recent(g.threads) }));
	const current = threads.find((t) => t.id === id);
	const active = current && groups.find((g) => g.threads.includes(current));
	function recent(chats: Thread[]) {
		return (data ?? [])
			.filter((item) => chats.some((t) => t.id === item.threadId))
			.sort((a, b) => Date.parse(b.sentAt) - Date.parse(a.sentAt))
			.slice(0, 3);
	}
	const query = filter.trim().toLowerCase();
	const shown = groups.filter((g) =>
		[g.name, ...g.threads.map(sender), ...g.last.map((item) => item.body)].some((value) =>
			value.toLowerCase().includes(query),
		),
	);
	const open = (id: string) => move({ offset, id });
	return (
		<div className={m.panes} data-split={!!active}>
			<section className={m.directory} aria-label="Conversations">
				<Search
					aria-label="Find a person or recent message on this page"
					value={filter}
					onValueChange={find}
					placeholder={active ? "Filter this page" : "Filter by name, number or message"}
				/>
				{unavailable && <RowNote>Contact names unavailable. Showing addresses.</RowNote>}
				{error ? <ErrorLine text={error} /> : !data && <Loading label="Loading recent messages" />}
				<div className={m.scroller}>
					{data && !shown.length && <RowNote>No matches on this page.</RowNote>}
					{shown.map((person) => {
						const t = person.threads[0];
						const group = t.addresses.length > 1;
						const known = person.name !== sender(t);
						const count = person.threads.reduce((sum, item) => sum + item.messageCount, 0);
						const { last } = person;
						const detail =
							person.threads.length > 1
								? `${person.threads.length} chats`
								: group
									? `Group · ${t.addresses.length} people`
									: known
										? sender(t)
										: "";
						return (
							<button
								type="button"
								className={m.thread}
								key={t.id}
								aria-current={person === active ? "true" : undefined}
								onClick={() => open(person === active && current ? current.id : t.id)}
							>
								<span className={m.participant}>
									<span className={m.avatar} aria-hidden="true">
										{group ? (
											<GroupIcon size={20} />
										) : known ? (
											person.name
												.split(/\s+/)
												.slice(0, 2)
												.map((w) => w[0])
												.join("")
												.toUpperCase()
										) : (
											<PersonIcon size={20} />
										)}
									</span>
									<span className={m.summary}>
										<span className={m.title}>
											{person.threads.some((v) => !v.read) && <span className={m.unread}>Unread</span>}
											<span className={s.snippet} title={person.name}>
												{person.name}
											</span>
										</span>
										{detail && <span className={`${m.meta} ${s.snippet}`}>{detail}</span>}
									</span>
									<Count value={count} />
									{active && <Stamp date={new Date(t.lastMessageAt)} />}
								</span>
								{last.length > 0 && (
									<span className={m.exchange}>
										{last.map((item) => {
											const incoming = item.type === "INBOX";
											const who = incoming
												? group
													? names.get(phoneNumber(item.address))?.name || item.address
													: ""
												: item.type === "SENT"
													? "You"
													: item.type;
											return (
												<span key={item.id} className={incoming ? m.received : m.sent}>
													{who && <b>{who} · </b>}
													<span dir="auto">{item.body || (item.isMms ? "MMS attachment" : "—")}</span>
													<Time value={item.sentAt} />
												</span>
											);
										})}
									</span>
								)}
							</button>
						);
					})}
					<Pager offset={offset} size={chatPageSize} more={more} go={(offset) => move({ offset })} />
				</div>
			</section>
			{active && current && (
				<Conversation
					key={current.id}
					held={held}
					manage={manage}
					thread={current}
					person={active}
					names={names}
					archived={archived}
					open={open}
					reply={reply}
				/>
			)}
		</div>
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
