import { OpenInNewIcon, ReplyIcon, useAction } from "@earendil-works/pi-roam/v1/web";
import { usePaneShown } from "@earendil-works/pi-roam/v1/web/layout";
import { useEffect, useLayoutEffect, useState } from "react";
import { Attachments } from "./attachments.tsx";
import { useReaderCompose } from "./compose-pane.tsx";
import type { Letter } from "./contract.ts";
import { useScrollPosition } from "./layout.tsx";
import s from "./mail.module.css";
import type { OpenMessage } from "./mail-layout.tsx";
import { MessageBody } from "./message-body.tsx";
import { useReadDelay } from "./read-delay.ts";
import type { Held } from "./web.tsx";

export function Detail({
	held,
	id,
	threads,
	poll,
	autoRead,
	place,
	back,
	openMessage,
}: {
	held: Held;
	id: string;
	threads: boolean;
	poll: () => Promise<void>;
	autoRead: boolean;
	place: string;
	back?: () => void;
	openMessage?: OpenMessage;
}) {
	const read = held.can.read!;
	const { edit: compose, editor } = useReaderCompose(id, threads, !openMessage);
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
			}
		});
		return () => {
			active = false;
		};
	}, [id, threads, overlap, read]);
	const shown = usePaneShown();
	const receipt = useReadDelay(held, letters, shown && autoRead && !editor, poll);
	const ref = useScrollPosition<HTMLElement>(place, id, !!letters && !editor);
	const full = !!back;
	useLayoutEffect(() => {
		if (full) ref.current?.focus({ preventScroll: true });
	}, [full, ref]);
	const content = editor ?? (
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
									title="Open in new tab"
									aria-label="Open in new tab"
									onClick={() => openMessage(id, threads, m.subject)}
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
	return (
		<article
			ref={ref}
			tabIndex={openMessage ? -1 : undefined}
			className={openMessage ? s.reader : `${s.reader} ${s.detached}`}
			onKeyDown={(e) => {
				if (
					back &&
					e.key === "Escape" &&
					!e.defaultPrevented &&
					e.currentTarget.contains(e.target as Node) &&
					!(e.target as Element).closest("[contenteditable],input")
				) {
					e.preventDefault();
					e.stopPropagation();
					back();
				}
			}}
		>
			{content}
		</article>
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
