import { ArrowBackIcon, DeleteIcon, LockIcon } from "@earendil-works/pi-roam/v1/web";
import { useLayoutEffect, useRef, useState } from "react";
import c from "./compose.module.css";
import type { Draft, Letter, Status } from "./contract.ts";
import type { Copy } from "./draft-edit.tsx";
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
type ComposerProps = {
	held: Held;
	item: Copy;
	status: Status | undefined;
	pollError: string | undefined;
	change: (patch: Partial<Draft>) => void;
	save: () => void;
	send: () => void;
	retryFiling: () => void;
	share: () => void;
	reload: () => void;
	discard: () => void;
	copy: () => void;
	back?: (() => void) | undefined;
};
const titles = { new: "New mail", reply: "Reply", replyAll: "Reply all", forward: "Forward" };
function saveLabel(item: Copy, status: Status | undefined) {
	if (item.closing === "discard") return "Discarding…";
	if (item.saving || item.closing) return "Saving…";
	if (item.dirty) return "Unsaved";
	if (!item.revision) return "";
	switch (item.state) {
		case "pending":
			return status?.error && !status.phase ? "Saved on Pi — sync failed" : "Saved on Pi — pending sync";
		case "synced":
			return "Synced to mailbox";
		case "paused":
			return "Saved on Pi — sync paused";
		default:
			return "Saved on Pi";
	}
}
export function Composer({
	held,
	item,
	status,
	pollError,
	change,
	save,
	send,
	retryFiling,
	share,
	reload,
	discard,
	copy,
	back,
}: ComposerProps) {
	const { draft, dirty, saving, closing, error, revision, state, sending, sendError, submission } = item;
	const { omittedFiles, mode, forwarded } = draft;
	const [focusTo] = useState(!draft.to.length);
	const [choice, ask] = useState<{ action: "discard" | "reload" | "send"; draft: Draft }>();
	const confirm = choice?.draft === draft ? choice.action : undefined;
	const pane = useRef<HTMLElement>(null);
	useLayoutEffect(() => {
		// Keyboard submission may start near the bottom of a long reply.
		if (pane.current && (confirm || sendError || sending || submission)) pane.current.scrollTop = 0;
	}, [confirm, sendError, sending, submission]);
	if (submission) return <Submitted held={held} item={item} back={back} retryFiling={retryFiling} discard={discard} />;
	const canSend = !!held.can.send && !!status?.sending;
	const invalid = ![...draft.to, ...draft.cc, ...draft.bcc].some((address) => address.trim())
		? "Add at least one recipient before sending."
		: !dirty && !revision
			? "Edit this message before sending."
			: "";
	const omitted = [!draft.subject.trim() && "a subject", omittedFiles && "the original attachments"]
		.filter(Boolean)
		.join(" and ");
	function requestSend() {
		if (!canSend || sending || closing) return;
		if (invalid || omitted) return ask({ action: "send", draft });
		ask(undefined);
		send();
	}
	const agents = status?.agentDrafts || item.shared || item.agentCreated;
	const conflict = state === "conflict";
	const copyButton = (
		<button type="button" disabled={saving} onClick={copy}>
			Save as new draft
		</button>
	);
	return (
		<section
			ref={pane}
			className={`${s.shell} ${c.compose}`}
			aria-label="Compose mail"
			inert={!!closing}
			onKeyDownCapture={(event) => {
				if (!(event.ctrlKey || event.metaKey) || event.nativeEvent.isComposing) return;
				const submit = canSend && event.key === "Enter" && !event.altKey && !event.shiftKey;
				if (!submit && event.key.toLowerCase() !== "s") return;
				event.preventDefault();
				event.stopPropagation();
				if (sending || closing || event.repeat) return;
				if (submit) requestSend();
				else save();
			}}
		>
			<header className={c.header}>
				{back && (
					<button
						type="button"
						aria-label="Back to mail"
						title="Save and return to mail"
						disabled={sending}
						onClick={back}
					>
						<ArrowBackIcon />
					</button>
				)}
				<strong>{titles[mode]}</strong>
				<output>
					{!sending && item.updated && <span>Draft updated</span>} {sending ? "Sending…" : saveLabel(item, status)}
				</output>
				<button
					type="button"
					className={c.save}
					aria-label="Save draft"
					title="Save draft on Pi · Ctrl/⌘+S"
					disabled={!dirty || saving || sending}
					onClick={save}
				>
					Save
				</button>
				<button
					type="button"
					aria-label="Discard draft"
					title="Discard draft"
					disabled={saving || sending}
					onClick={() => (dirty || revision ? ask({ action: "discard", draft }) : discard())}
				>
					<DeleteIcon />
				</button>
				{canSend && (
					<button
						key={item.reset}
						className={c.send}
						type="button"
						title="Send · Ctrl/⌘+Enter"
						aria-keyshortcuts="Control+Enter Meta+Enter"
						disabled={sending}
						onClick={requestSend}
					>
						Send
					</button>
				)}
			</header>
			<div className={c.sheet} inert={!!sending}>
				{sendError && (
					<div role="alert" className={c.confirm}>
						Not sent. {sendError}
					</div>
				)}
				{confirm === "send" && canSend && (
					<div role="alert" className={c.confirm}>
						{invalid || `Send without ${omitted}?`}
						{!invalid && (
							<button
								type="button"
								onClick={() => {
									ask(undefined);
									send();
								}}
							>
								Send anyway
							</button>
						)}
						<button type="button" onClick={() => ask(undefined)}>
							Keep editing
						</button>
					</div>
				)}
				{agents && (
					<small className={c.agents}>
						{item.agentCreated && <span>Agent-created · All mailbox editors can edit</span>}
						{(status?.agentDrafts || item.shared) && (
							<>
								<span>
									{status && !status.agentDrafts
										? "Agent access paused"
										: item.shared
											? "All authorized mailbox agents can edit"
											: "Allow all authorized mailbox agents to edit"}
								</span>
								<button
									type="button"
									title="Sharing lets all authorized mailbox agents read and edit recipients (including Bcc), subject and editable text, not locked forwards."
									disabled={saving || (!dirty && !revision)}
									onClick={share}
								>
									{item.shared ? "Stop sharing" : "Share with agents"}
								</button>
							</>
						)}
					</small>
				)}
				{conflict && (
					<div role="alert" className={c.confirm}>
						Conflict: the mailbox draft changed or was removed. Edits to this copy stay on Pi.
						{copyButton}
					</div>
				)}
				{!status || pollError ? (
					<small className={c.sharing}>
						Draft sync status unavailable. {conflict ? "New drafts" : "Saved edits"} may be shared with mailbox
						readers.
					</small>
				) : status.draftFolder ? (
					<small
						className={c.sharing}
						title="At the next mailbox refresh, synced drafts become visible to people and agents with Read access."
					>
						{!state && revision > 0 && !dirty && !item.shared && !item.agentCreated && "Private until edited. "}
						{conflict ? "New copies sync" : state === "paused" ? "Sync paused" : "Edits sync"} ·{" "}
						<bdi>{status.draftFolder}</bdi> · Visible to mailbox readers
					</small>
				) : null}
				{(error || item.shareError) && (
					<div role="alert" className={c.confirm}>
						{item.shareError && <span>Could not change sharing. {item.shareError}</span>}
						{error && dirty ? "Save failed. " : ""}
						{error}{" "}
						{agents && revision > 0 && (
							<button
								type="button"
								disabled={saving}
								onClick={() => (dirty ? ask({ action: "reload", draft }) : reload())}
							>
								Reload latest
							</button>
						)}
						{dirty && error && (
							<>
								<button type="button" onClick={save}>
									Retry
								</button>
								{!conflict && copyButton}
							</>
						)}
					</div>
				)}
				{confirm && confirm !== "send" && (
					<div role="alert" className={c.confirm}>
						{confirm === "reload"
							? "Discard your unsaved edits and load the latest draft?"
							: state === "pending" || state === "synced"
								? "Discard this draft? Pi will also remove any synced copy from the mailbox on the next sync."
								: conflict || state === "paused"
									? "Discard only the copy on Pi? The mailbox won’t change."
									: "Discard this draft?"}
						<button
							type="button"
							disabled={saving}
							onClick={() => {
								ask(undefined);
								if (confirm === "reload") reload();
								else discard();
							}}
						>
							{confirm === "reload" ? "Discard edits" : "Discard"}
						</button>
						<button type="button" onClick={() => ask(undefined)}>
							Keep editing
						</button>
					</div>
				)}
				<div className={c.field}>
					<span>From</span>
					<bdi>{draft.from || "No email address configured"}</bdi>
				</div>
				<Recipients
					key={`addresses-${item.reset}`}
					held={held}
					value={draft}
					onChange={change}
					focusTo={focusTo && !item.reset}
				/>
				<label className={c.field}>
					<span>Subject</span>
					<input
						value={draft.subject}
						onChange={(e) => change({ subject: e.target.value })}
						onKeyDown={(e) => {
							// Go straight to the body. Shift+Tab there reaches the formatting controls.
							if (e.shiftKey || (e.key !== "Tab" && e.key !== "Enter") || e.nativeEvent.isComposing) return;
							const body = e.currentTarget
								.closest("section")
								?.querySelector<HTMLElement>("[contenteditable=true]");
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
				{/* Only an external replacement starts a new Tiptap document and undo history. */}
				<RichText
					key={item.reset}
					initial={draft.body || ""}
					focus={!focusTo && !item.reset}
					onChange={(body) => change({ body })}
				>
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
			</div>
		</section>
	);
}

// A submitted draft is a receipt, not a new editor. Keep its contents
// readable and selectable without mounting any editing controls or undo state.
function Submitted({
	held,
	item,
	back,
	retryFiling,
	discard,
}: Pick<ComposerProps, "held" | "item" | "back" | "retryFiling" | "discard">) {
	const { draft, submission, error, sendError, sending, closing } = item;
	const [confirm, ask] = useState(false);
	const body = useRef<HTMLDivElement>(null);
	useLayoutEffect(() => {
		body.current?.replaceChildren(cleanBody(draft.body ?? ""));
	}, [draft.body]);
	return (
		<section className={`${s.shell} ${c.compose}`} aria-label="Compose mail" inert={!!closing}>
			<header className={c.header}>
				{back && (
					<button type="button" aria-label="Back to mail" disabled={sending} onClick={back}>
						<ArrowBackIcon />
					</button>
				)}
				<strong>{titles[draft.mode]}</strong>
				<output>{closing ? "Discarding…" : sending ? "Filing…" : "Read only"}</output>
				{submission === "unknown" && (
					<button type="button" aria-label="Discard draft" title="Discard draft" onClick={() => ask(true)}>
						<DeleteIcon />
					</button>
				)}
			</header>
			<div role="alert" className={c.confirm}>
				{submission === "accepted" ? (
					<>
						<strong>Accepted by mail server.</strong>
						{sendError || "Sent filing or draft cleanup is incomplete."} Retrying will not send another message.
						{held.can.send && (
							<button type="button" disabled={sending} onClick={retryFiling}>
								Retry filing
							</button>
						)}
					</>
				) : submission === "unknown" ? (
					<>
						<strong>Delivery status unknown</strong> This message may have been sent. Check Sent and confirm with
						the recipients before sending another copy.
						{sendError && <span>{sendError}</span>}
					</>
				) : (
					"Sending… Reopen this draft to check its status."
				)}
				{error && <span>{error}</span>}
			</div>
			{confirm && submission === "unknown" && (
				<div role="alert" className={c.confirm}>
					Discard this draft? This cannot recall a message that was already sent.
					{(item.state === "pending" || item.state === "synced") &&
						" Pi will remove any synced draft on the next sync."}
					<button
						type="button"
						onClick={() => {
							ask(false);
							discard();
						}}
					>
						Discard
					</button>
					<button type="button" onClick={() => ask(false)}>
						Cancel
					</button>
				</div>
			)}
			{[
				["From", draft.from],
				["To", draft.to.join(", ")],
				["Cc", draft.cc.join(", ")],
				["Bcc", draft.bcc.join(", ")],
				["Subject", draft.subject || "(No subject)"],
			].map(
				([label, value]) =>
					value && (
						<div className={c.field} key={label}>
							<span>{label}</span>
							<bdi>{value}</bdi>
						</div>
					),
			)}
			<div className={`${c.editor} ${c.preview}`} ref={body} />
			{draft.forwarded && <Forwarded held={held} m={draft.forwarded} />}
		</section>
	);
}

function Forwarded({ held, m, edit }: { held: Held; m: Letter; edit?: () => void }) {
	return (
		<section className={`${s.letter} ${c.forwarded}`} aria-label="Locked forwarded message">
			<header>
				<strong>
					<LockIcon /> Forwarded message
				</strong>
				{edit && (
					<>
						<button type="button" onClick={edit}>
							Edit forwarded message
						</button>
						<small>Editing will simplify formatting.</small>
					</>
				)}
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
