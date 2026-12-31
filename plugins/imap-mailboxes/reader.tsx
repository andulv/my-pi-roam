import { OpenInNewIcon, ReplyIcon, useAction } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useState } from "react";
import { Attachments } from "./attachments.tsx";
import { useReaderCompose } from "./compose-pane.tsx";
import type { Letter } from "./contract.ts";
import s from "./mail.module.css";
import { MessageBody } from "./message-body.tsx";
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
	const { edit: compose, editor } = useReaderCompose(id, threads);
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
	const receipt = useReadDelay(held, letters, autoRead && !editor, poll);
	if (editor) return editor;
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
					<MessageBody held={held} m={m}>
						{compose && (
							<div className={s.replyActions}>
								<button
									type="button"
									onMouseDown={(e) => e.preventDefault()}
									onClick={(e) => compose("reply", selectedQuote(e.currentTarget, m))}
								>
									<ReplyIcon />
									Reply
								</button>
								<button
									type="button"
									onMouseDown={(e) => e.preventDefault()}
									onClick={(e) => compose("replyAll", selectedQuote(e.currentTarget, m))}
								>
									Reply all
								</button>
								<button type="button" onClick={() => compose("forward", m)}>
									Forward
									<ReplyIcon />
								</button>
							</div>
						)}
					</MessageBody>
					{m.files.length > 0 && <Attachments held={held} message={m} />}
				</section>
			))}
		</>
	);
}

// Only quote a selection *in this letter*. A selection in the thread header,
// another letter or the message list must not replace the original.
function selectedQuote(button: HTMLButtonElement, m: Letter) {
	const letter = button.closest("section");
	const doc = letter?.querySelector("iframe")?.contentDocument;
	const body = doc?.body ?? letter?.querySelector(`.${s.body}`);
	const selection = body?.ownerDocument.getSelection();
	if (!body || !selection?.rangeCount || !selection.toString().trim()) return m;
	const range = selection.getRangeAt(0);
	if (!body.contains(range.commonAncestorContainer)) return m;
	const wrapper = body.ownerDocument.createElement("div");
	if (doc) wrapper.append(range.cloneContents());
	return { ...m, plain: selection.toString(), html: wrapper.innerHTML };
}
