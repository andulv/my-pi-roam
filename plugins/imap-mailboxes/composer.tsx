import { ArrowBackIcon, DeleteIcon, LockIcon } from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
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
	share,
	reload,
	discard,
	copy,
	back,
}: ComposerProps) {
	const { draft, dirty, saving, closing, error, revision, state } = item;
	const { omittedFiles, mode, forwarded } = draft;
	const [focusTo] = useState(!draft.to.length);
	const [choice, ask] = useState<{ action: "discard" | "reload"; draft: Draft }>();
	const confirm = choice?.draft === draft ? choice.action : undefined;
	const agents = status?.agentDrafts || item.shared || item.agentCreated;
	const conflict = state === "conflict";
	const copyButton = (
		<button type="button" disabled={saving} onClick={copy}>
			Save as new draft
		</button>
	);
	return (
		<section
			className={`${s.shell} ${c.compose}`}
			aria-label="Compose mail"
			inert={!!closing}
			onKeyDownCapture={(event) => {
				if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
					event.preventDefault();
					event.stopPropagation();
					save();
				}
			}}
		>
			<header className={c.header}>
				{back && (
					<button type="button" aria-label="Back to mail" title="Save and return to mail" onClick={back}>
						<ArrowBackIcon />
					</button>
				)}
				<strong>{titles[mode]}</strong>
				<output>
					{item.updated && <span>Draft updated</span>} {saveLabel(item, status)}
				</output>
				<button
					type="button"
					className={c.save}
					aria-label="Save draft"
					title="Save draft on Pi · Ctrl/⌘+S"
					disabled={!dirty || saving}
					onClick={save}
				>
					Save
				</button>
				<button
					type="button"
					aria-label="Discard draft"
					title="Discard draft"
					disabled={saving}
					onClick={() => (dirty || revision ? ask({ action: "discard", draft }) : discard())}
				>
					<DeleteIcon />
				</button>
			</header>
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
			{confirm && (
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
