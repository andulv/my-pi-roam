import { Button } from "@earendil-works/elanor-react";
import { ChatBubbleIcon, ErrorLine, OpenInNewIcon, RowNote } from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import s from "./android.module.css";
import { Find, icons, Pager, Time } from "./browse.tsx";
import { type Client, useLoad } from "./client.ts";
import { Composer } from "./compose.tsx";
import { phoneNumber } from "./connection.ts";
import type { Book, Card } from "./contract.ts";
export function Collection(client: Client & { kind: Book }) {
	const [offset, go] = useState(0);
	const [query, search] = useState("");
	const [number, write] = useState("");
	const [notice, notify] = useState("");
	if (number)
		return (
			<Composer
				{...client}
				initial={number}
				close={(message) => {
					write("");
					notify(message);
				}}
			/>
		);
	return (
		<>
			<Find
				label={`Search ${client.kind.toLowerCase()}`}
				max={100}
				query={query}
				search={(value) => {
					go(0);
					search(value);
				}}
			/>
			{notice && <output>{notice}</output>}
			<Results
				{...client}
				offset={offset}
				query={query}
				key={JSON.stringify([offset, query])}
				go={go}
				write={write}
			/>
		</>
	);
}
function Results({
	held,
	manage,
	kind,
	offset,
	query,
	go,
	write,
}: Client & { kind: Book; offset: number; query: string; go: (i: number) => void; write: (n: string) => void }) {
	const { data, pending, error } = useLoad(held, (ctx) => manage.cards({ kind, offset, query }, ctx));
	return (
		<>
			<ErrorLine text={error} />
			{pending && <RowNote>Loading…</RowNote>}
			{data && (
				<>
					{!data.length && <RowNote>No results. Check the search and phone permissions.</RowNote>}
					<div>
						{data.slice(0, 20).map((v) => (
							<Entry key={v.id} kind={kind} item={v} write={write} />
						))}
					</div>
					<Pager go={go} size={20} offset={offset} more={data.length > 20} />
				</>
			)}
		</>
	);
}

// Plain Desktop ContactListItem, CallListItem and AppListItem, with local initials instead of an avatar request.
function Entry({ item, kind, write }: { item: Card; kind: Book; write: (n: string) => void }) {
	const Icon = icons[kind];
	const { title, subtitle, date, numbers, detail } = item;
	const mark =
		kind === "Contacts" && title !== "Unnamed contact" ? (
			<span aria-hidden="true" className={s.initials}>
				{title
					.trim()
					.split(/\s+/)
					.slice(0, 2)
					.map((part) => Array.from(part)[0])
					.join("")
					.toLocaleUpperCase()}
			</span>
		) : (
			<Icon className={s.mark} />
		);
	if (kind === "Notes")
		return (
			<details className={s.entry}>
				<summary className={s.row}>
					{mark}
					<span>
						{title}
						{subtitle && <small className={s.snippet}>{subtitle}</small>}
					</span>
					<Time value={date} />
				</summary>
				<div className={s.note} dir="auto">
					{detail || "Empty note"}
				</div>
			</details>
		);
	return (
		<article className={s.row}>
			{mark}
			<div className={s.body}>
				{kind === "Feed entries" && detail ? (
					<a href={detail} target="_blank" rel="noopener noreferrer">
						{title} <OpenInNewIcon size={16} />
					</a>
				) : (
					title
				)}
				{subtitle && <small>{subtitle}</small>}
				{date && <Time value={date} />}
			</div>
			{!!numbers.length && (
				<div className={s.numbers}>
					{numbers.map((n) => (
						<div key={n}>
							<span>{n}</span>
							{phoneNumber(n) && (
								<Button
									hierarchy="tertiary"
									density="compact"
									aria-label={`Write SMS to ${n}`}
									onClick={() => write(phoneNumber(n))}
								>
									<ChatBubbleIcon size={16} /> SMS
								</Button>
							)}
						</div>
					))}
				</div>
			)}
		</article>
	);
}
