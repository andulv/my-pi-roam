import { Button, Input } from "@earendil-works/elanor-react";
import { ErrorLine, RowNote } from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import s from "./android.module.css";
import { type Client, useLoad } from "./client.ts";
import { Composer } from "./compose.tsx";
import { phoneNumber } from "./connection.ts";
import type { Book } from "./contract.ts";
import { Pager } from "./files-view.tsx";
export function Collection(client: Client & { kind: Book }) {
	const [offset, go] = useState(0);
	const [query, search] = useState("");
	const [input, type] = useState("");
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
			<h3>{client.kind}</h3>
			<form
				className={s.search}
				onSubmit={(e) => {
					e.preventDefault();
					go(0);
					search(input.trim());
				}}
			>
				<Input
					aria-label={`Search ${client.kind}`}
					value={input}
					onValueChange={type}
					maxLength={100}
					placeholder={`Search ${client.kind.toLowerCase()}`}
				/>
				<Button type="submit" hierarchy="secondary">
					Search
				</Button>
			</form>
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
							<div key={v.id} className={s.row}>
								<span>
									<strong>{v.title}</strong>
									<small>
										{[v.subtitle, v.date && new Date(v.date).toLocaleString()].filter(Boolean).join(" · ")}
									</small>
									{v.numbers.map((n) => (
										<div className={s.nav} key={n}>
											{n}
											{phoneNumber(n) && (
												<Button hierarchy="tertiary" onClick={() => write(phoneNumber(n))}>
													SMS
												</Button>
											)}
										</div>
									))}
									{kind === "Feed entries" && v.detail ? (
										<a href={v.detail} target="_blank" rel="noopener noreferrer">
											Open article
										</a>
									) : (
										v.detail && (
											<details>
												<summary>Read</summary>
												<div className={s.note}>{v.detail}</div>
											</details>
										)
									)}
								</span>
							</div>
						))}
					</div>
					<Pager go={go} size={20} offset={offset} more={data.length > 20} />
				</>
			)}
		</>
	);
}
