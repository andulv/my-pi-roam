import { ArrowBackIcon, LockIcon } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useState } from "react";
import c from "./compose.module.css";
import type { ComposeMode, prepareCompose } from "./compose-model.ts";
import type { Letter } from "./contract.ts";
import { RichText } from "./editor.tsx";
import s from "./mail.module.css";
import { cleanBody } from "./markup.ts";
import { MessageBody } from "./message-body.tsx";
import { Recipients } from "./recipients.tsx";
import type { Held } from "./web.tsx";

function appendText(parent: HTMLElement, text: string) {
	for (const [i, line] of text.split(/\r?\n/).entries()) {
		if (i) parent.append(document.createElement("br"));
		parent.append(line);
	}
}
// One editable document. Give the caret its own paragraph above the original,
// and never interpolate sender-controlled headers or plain text as HTML.
export function quoteMessage(message: Letter, forward: boolean) {
	const date = new Date(message.date * 1000).toLocaleString();
	const header = document.createElement("p");
	if (forward) {
		const heading = document.createElement("strong");
		heading.textContent = "Forwarded message";
		header.append(heading, document.createElement("br"));
		appendText(
			header,
			[
				`From: ${message.from}`,
				`Date: ${date}`,
				`Subject: ${message.subject}`,
				message.to && `To: ${message.to}`,
				message.cc && `Cc: ${message.cc}`,
			]
				.filter(Boolean)
				.join("\n"),
		);
	} else header.textContent = `On ${date}, ${message.from} wrote:`;
	const original = document.createElement("blockquote");
	const clean = message.html ? cleanBody(message.html, "quote") : undefined;
	if (clean?.textContent.trim()) original.append(...Array.from(clean.childNodes));
	else appendText(original, message.plain.trimEnd());
	return `<p></p>${header.outerHTML}${original.outerHTML}`;
}
export type Draft = ReturnType<typeof prepareCompose> & {
	from: string;
	mode: ComposeMode;
	body?: string;
	forwarded?: Letter;
	omittedFiles?: number;
	dirty?: boolean;
};
export type ComposerProps = {
	held: Held;
	draft: Draft;
	update: (patch: Partial<Draft>) => void;
	back?: (() => void) | undefined;
};
const titles = { new: "New mail", reply: "Reply", replyAll: "Reply all", forward: "Forward" };
export function Composer({ held, draft, update, back }: ComposerProps) {
	const { omittedFiles, mode, forwarded } = draft;
	const [focusTo] = useState(!draft.to.length);
	const [confirm, ask] = useState(false);
	function change(patch: Partial<Draft>) {
		update({ ...patch, dirty: true });
	}
	useEffect(() => {
		if (!draft.dirty) return;
		function warn(e: BeforeUnloadEvent) {
			e.preventDefault();
			e.returnValue = true;
		}
		window.addEventListener("beforeunload", warn);
		return () => window.removeEventListener("beforeunload", warn);
	}, [draft.dirty]);
	return (
		<section className={`${s.shell} ${c.compose}`} aria-label="Compose mail">
			<header className={c.header}>
				{back && (
					<button
						type="button"
						aria-label="Back to mail"
						title="Back to mail"
						onClick={() => (draft.dirty ? ask(true) : back())}
					>
						<ArrowBackIcon />
					</button>
				)}
				<strong>{titles[mode]}</strong>
				<span>Unsaved · No saving or sending yet</span>
			</header>
			{back && confirm && (
				<div role="alert" className={c.confirm}>
					Discard this message?
					<button type="button" onClick={back}>
						Discard
					</button>
					<button type="button" onClick={() => ask(false)}>
						Keep editing
					</button>
				</div>
			)}
			<div className={c.field}>
				<span>From</span>
				<bdi>{draft.from || "No email address configured"}</bdi>
			</div>
			<Recipients held={held} value={draft} onChange={change} focusTo={focusTo} />
			<label className={c.field}>
				<span>Subject</span>
				<input
					value={draft.subject}
					onChange={(e) => change({ subject: e.target.value })}
					onKeyDown={(e) => {
						// Go straight to the body. Shift+Tab there reaches the formatting controls.
						if (e.shiftKey || (e.key !== "Tab" && e.key !== "Enter") || e.nativeEvent.isComposing) return;
						const body = e.currentTarget.closest("section")?.querySelector<HTMLElement>("[contenteditable=true]");
						if (body) {
							e.preventDefault();
							body.focus();
						}
					}}
				/>
			</label>
			{!!omittedFiles && (
				<small className={c.omitted}>Original attachments are not included ({omittedFiles}).</small>
			)}
			<RichText initial={draft.body || ""} focus={!focusTo} onChange={(body) => change({ body })}>
				{(append) =>
					forwarded && (
						<Forwarded
							held={held}
							m={forwarded}
							edit={() => change({ body: append(quoteMessage(forwarded, true)), forwarded: undefined })}
						/>
					)
				}
			</RichText>
		</section>
	);
}

function Forwarded({ held, m, edit }: { held: Held; m: Letter; edit: () => void }) {
	return (
		<section className={`${s.letter} ${c.forwarded}`} aria-label="Locked forwarded message">
			<header>
				<strong>
					<LockIcon /> Forwarded message
				</strong>
				<button type="button" onClick={edit}>
					Edit forwarded message
				</button>
				<small>Editing will simplify formatting.</small>
			</header>
			<div>
				From: <bdi>{m.from}</bdi>
			</div>
			<div>Date: {new Date(m.date * 1000).toLocaleString()}</div>
			<div>
				Subject: <bdi>{m.subject}</bdi>
			</div>
			{m.to && (
				<div>
					To: <bdi>{m.to}</bdi>
				</div>
			)}
			{m.cc && (
				<div>
					Cc: <bdi>{m.cc}</bdi>
				</div>
			)}
			<MessageBody held={held} m={m} />
		</section>
	);
}
