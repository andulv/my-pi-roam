import { OpenInNewIcon, useAction } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useMemo, useState } from "react";
import { Attachments } from "./attachments.tsx";
import type { Letter } from "./contract.ts";
import s from "./mail.module.css";
import { safeMarkup } from "./markup.ts";
import type { OpenMessage } from "./message-pane.tsx";
import { useReadDelay } from "./read-delay.ts";
import type { Held } from "./web.tsx";

export function Detail({
	held,
	id,
	threads,
	poll,
	autoRead,
	title,
	openMessage,
}: {
	held: Held;
	id: string;
	threads: boolean;
	poll: () => Promise<void>;
	autoRead: boolean;
	title?: (s: string | undefined) => void;
	openMessage?: OpenMessage;
}) {
	const read = held.can.read!;
	const { overlap } = useAction(held);
	const [letters, setLetters] = useState<Letter[]>(),
		[error, setError] = useState("");
	useEffect(() => {
		let active = true;
		void overlap((ctx) => read.openMail({ id, thread: threads }, ctx)).then((r) => {
			if (!active) return;
			if (r.kind === "failed") setError(r.error);
			else {
				setError(r.value.error);
				setLetters(r.value.letters);
				title?.(r.value.letters.length ? (r.value.letters[0].subject || "(No subject)").slice(0, 160) : undefined);
			}
		});
		return () => {
			active = false;
		};
	}, [id, threads, overlap, read, title]);
	const receipt = useReadDelay(held, letters, autoRead, poll);
	return (
		<>
			{error && (
				<div className={s.failure} role="alert">
					{error}
				</div>
			)}
			{receipt.failure && (
				<div role="alert" className={s.failure}>
					{receipt.failure}
				</div>
			)}
			{!letters && !error && <p>Opening…</p>}
			{letters?.length === 0 && !error && <p>Message no longer available.</p>}
			{letters?.map((m, i) => (
				<section
					className={s.letter}
					key={m.id}
					ref={(node) => {
						if (node) receipt.nodes.current.set(m.id, node);
						else receipt.nodes.current.delete(m.id);
					}}
				>
					{!i && (
						<div className={s.letterHeading}>
							<h2>{m.subject || "(No subject)"}</h2>
							{openMessage && (
								<button
									type="button"
									className={`${s.icon} ${s.detach}`}
									title={openMessage.label}
									aria-label={openMessage.label}
									onClick={() => openMessage.open(id, threads)}
								>
									<OpenInNewIcon />
								</button>
							)}
						</div>
					)}
					<div className={s.meta}>
						<strong>{m.from}</strong>
						<small>{new Date(m.date * 1000).toLocaleString()}</small>
					</div>
					<small>To: {m.to}</small>
					{m.cc && <small>Cc: {m.cc}</small>}
					<Body m={m} />
					{m.files.length > 0 && <Attachments held={held} message={m} />}
				</section>
			))}
		</>
	);
}
function Body({ m }: { m: Letter }) {
	const [html, toggle] = useState(!!m.html);
	const markup = useMemo(() => (html && m.html ? safeMarkup(m.html) : ""), [html, m.html]);
	return (
		<>
			{m.html && m.plain && (
				<button type="button" onClick={() => toggle(!html)}>
					{html ? "Plain text" : "Formatted text"}
				</button>
			)}
			{markup ? (
				<iframe title="Formatted message · remote content blocked" sandbox="" srcDoc={markup} />
			) : (
				<p className={s.body}>{m.plain || "No text body."}</p>
			)}
		</>
	);
}
