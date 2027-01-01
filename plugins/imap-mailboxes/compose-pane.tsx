import type { ThingId } from "@earendil-works/pi-roam/v1";
import { plugin, slotOf, useAction, useHost, usePageSlot } from "@earendil-works/pi-roam/v1/web";
import { createContext, type ReactNode, useContext } from "react";
import { type ComposeMode, prepareCompose } from "./compose-model.ts";
import { quoteMessage } from "./composer.tsx";
import type { Draft, Letter } from "./contract.ts";
import { type Account, changes, copies, DraftEditor, failed } from "./draft-edit.tsx";
import s from "./mail.module.css";
import type { Held } from "./web.tsx";

const mail = plugin("catherder.imap-mailboxes");
type Target = { id: string; thread: boolean };
type Open = (mode: ComposeMode, source?: Letter | Target, inReader?: string) => void;
const OpenCompose = createContext<(Account & { held: Held; open: Open; resume: (id: string) => void }) | undefined>(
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

// Keep an in-place edit with its reader when browsing another row or tab.
// A detached message and a list preview of it are distinct readers.
const inline = mail.pageSlot<string | undefined>("reader-edit", { initial: undefined });
const sourceReader = mail.pageSlot<string | undefined>("draft-source", { initial: undefined });
export function useReaderCompose(id: string, threads: boolean, detached: boolean) {
	const ctx = useContext(OpenCompose);
	const key = JSON.stringify([ctx?.workspace, ctx?.thing, detached, id, threads]);
	const [token, show] = usePageSlot(inline, key);
	return {
		edit: ctx ? (mode: ComposeMode, m: Letter) => ctx.open(mode, m, key) : undefined,
		editor:
			ctx && token ? (
				<DraftEditor
					key={token}
					id={token}
					held={ctx.held}
					thing={ctx.thing}
					workspace={ctx.workspace}
					close={() => show(undefined)}
				/>
			) : null,
	};
}

export function ComposeHost({
	workspace,
	thing,
	held,
	children,
	show,
}: Account & { held: Held; children: ReactNode; show: (id: string) => void }) {
	const host = useHost();
	const { run, pending, error } = useAction(held);
	const [unsaved] = usePageSlot(failed, thing);
	function resume(id: string) {
		if (!held.can.compose) return;
		// Transfer an inline reply to its own pane rather than leaving a
		// second editor with a stale document and independent undo history.
		const reader = slotOf(host, sourceReader, id).read();
		if (reader) {
			const edit = slotOf(host, inline, reader);
			if (edit.read() === id) edit.remove();
			slotOf(host, sourceReader, id).remove();
		}
		show(id);
	}
	async function open(mode: ComposeMode, source?: Letter | Target, inReader?: string) {
		const read = held.can.read;
		if (!read || !held.can.compose || pending) return;
		const r = await run(async (ctx) => {
			// A list action targets the clicked row, never the current preview.
			// Threads come back newest first, as in the reader.
			let message: Letter | undefined;
			if (source && "thread" in source) {
				const result = await read.openMail(source, ctx);
				message = result.letters[0];
				if (!message) throw new Error(result.error || "Message no longer available.");
			} else message = source;
			const [{ email, user }, headers] = await Promise.all([
				read.status({}, ctx),
				message && (mode === "reply" || mode === "replyAll")
					? read.replyReferences({ id: message.id }, ctx)
					: undefined,
			]);
			if (message && headers && !headers.error) message = { ...message, references: headers.references };
			return { message, email, user };
		});
		if (r.kind !== "done") return;
		const { message, email, user } = r.value;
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
		if (inReader) {
			slotOf(host, sourceReader, key).set(inReader);
			slotOf(host, inline, inReader).set(key);
		} else resume(key);
	}
	return (
		<OpenCompose.Provider value={held.can.compose ? { open, workspace, thing, held, resume } : undefined}>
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
