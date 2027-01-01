import type { ThingId } from "@earendil-works/pi-roam/v1";
import { plugin, slotOf, useAction, useHost, usePageSlot } from "@earendil-works/pi-roam/v1/web";
import { createContext, type ReactNode, useContext } from "react";
import { type ComposeMode, prepareCompose } from "./compose-model.ts";
import { quoteMessage } from "./composer.tsx";
import type { Draft, Letter } from "./contract.ts";
import { changes, copies, DraftEditor, failed } from "./draft-edit.tsx";
import s from "./mail.module.css";
import type { MailView } from "./web.tsx";

const mail = plugin("catherder.imap-mailboxes");
type Target = { id: string; thread: boolean };
type Open = (mode: ComposeMode, source?: Letter | Target, inReader?: string) => void;
const OpenCompose = createContext<{ mailbox: MailView; open: Open; resume: (id: string) => void } | undefined>(
	undefined,
);
export function useCompose() {
	return useContext(OpenCompose)?.open;
}

export function useDrafts(thing: ThingId) {
	const ctx = useContext(OpenCompose);
	const [stamp] = usePageSlot(changes, thing);
	return { stamp, open: (id: string) => ctx?.resume(id) };
}

// Each reader can have one inline reply. Opening that draft from Drafts transfers
// it to its own tab instead of creating two editors with independent undo histories.
const inline = mail.pageSlot<Record<string, string>>("inline-drafts", { initial: {} });
function withoutDraft(id: string) {
	return (old: Record<string, string>) => Object.fromEntries(Object.entries(old).filter(([, draft]) => draft !== id));
}
export function useReaderCompose(id: string, threads: boolean, detached: boolean) {
	const ctx = useContext(OpenCompose);
	const key = JSON.stringify([detached, id, threads]);
	const [edits, set] = usePageSlot(inline, ctx?.mailbox.thing);
	const draft = edits[key];
	return {
		edit: ctx ? (mode: ComposeMode, m: Letter) => ctx.open(mode, m, key) : undefined,
		editor:
			ctx && draft ? (
				<DraftEditor {...ctx.mailbox} key={draft} id={draft} close={() => set(withoutDraft(draft))} />
			) : null,
	};
}

export function ComposeHost({
	children,
	show,
	...mailbox
}: MailView & { children: ReactNode; show: (id: string) => void }) {
	const { held, workspace, thing, status } = mailbox;
	const host = useHost();
	const { run, pending, error } = useAction(held);
	const [unsaved] = usePageSlot(failed, thing);
	const edits = slotOf(host, inline, thing);
	function resume(id: string) {
		edits.set(withoutDraft(id));
		show(id);
	}
	async function open(mode: ComposeMode, source?: Letter | Target, inReader?: string) {
		const read = held.can.read;
		if (!read || !held.can.compose || !status || pending) return;
		const r = await run(async (ctx) => {
			// A list action targets the clicked row, never the current preview.
			// Threads come back newest first, as in the reader.
			let message: Letter | undefined;
			if (source && "thread" in source) {
				const result = await read.openMail(source, ctx);
				message = result.letters[0];
				if (!message) throw new Error(result.error || "Message no longer available.");
			} else message = source;
			if (message && (mode === "reply" || mode === "replyAll")) {
				const headers = await read.replyReferences({ id: message.id }, ctx);
				if (!headers.error) message = { ...message, references: headers.references };
			}
			return message;
		});
		if (r.kind !== "done") return;
		const message = r.value;
		const { email, user } = status;
		const from = email || (user.includes("@") ? user : "");
		const key = crypto.randomUUID();
		const draft: Draft = {
			...prepareCompose(mode, [from, user], message),
			from,
			mode,
			body: message && mode !== "forward" ? quoteMessage(message, false) : "",
			forwarded: mode === "forward" ? message : undefined,
			omittedFiles: message?.files.length,
		};
		slotOf(host, copies, key).set({ workspace, thing, draft, revision: 0 });
		if (inReader) edits.set((old) => ({ ...old, [inReader]: key }));
		else show(key);
	}
	return (
		<OpenCompose.Provider value={held.can.compose ? { open, mailbox, resume } : undefined}>
			{error && (
				<div className={s.failure} role="alert">
					{error}
				</div>
			)}
			{held.can.compose &&
				unsaved.map((id) => (
					<div key={id} className={s.failure}>
						Draft not saved.{" "}
						<button type="button" onClick={() => resume(id)}>
							Reopen unsaved draft
						</button>
					</div>
				))}
			{children}
		</OpenCompose.Provider>
	);
}
