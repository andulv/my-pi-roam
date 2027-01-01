import type { ThingId } from "@earendil-works/pi-roam/v1";
import {
	EditSquareIcon,
	plugin,
	type RouteShape,
	slotOf,
	useAction,
	useHost,
	usePageSlot,
	useThing,
} from "@earendil-works/pi-roam/v1/web";
import { useSessionTabs } from "@earendil-works/pi-roam/v1/web/coding";
import { type SideTabNameProps, sidePart, useSessionSide } from "@earendil-works/pi-roam/v1/web/transcript";
import { createContext, type ReactNode, useContext, useEffect, useState } from "react";
import { type ComposeMode, prepareCompose } from "./compose-model.ts";
import { quoteMessage } from "./composer.tsx";
import { type Draft, type Letter, Mailbox } from "./contract.ts";
import { type Account, changes, copies, DraftEditor, failed, reference } from "./draft-edit.tsx";
import s from "./mail.module.css";
import { messages } from "./messages.ts";
import type { Held } from "./web.tsx";

const mail = plugin("catherder.imap-mailboxes");
const pane = mail.sidePart<string | undefined>("compose");
const route: RouteShape<string | undefined> = {
	parse: ([key, ...inner]) =>
		!key || /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(key) ? { value: key, inner } : undefined,
	format: (key) => (key ? [key] : []),
};
type Target = { id: string; thread: boolean };
type Open = (mode: ComposeMode, source?: Letter | Target, inReader?: string) => void;
const OpenCompose = createContext<{ open: Open; scope: string; resume: (id: string) => void } | undefined>(undefined);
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
export function useReaderCompose(id: string, threads: boolean) {
	const ctx = useContext(OpenCompose);
	const key = JSON.stringify([ctx?.scope, id, threads]);
	const [token, show] = usePageSlot(inline, key);
	return {
		edit: ctx ? (mode: ComposeMode, m: Letter) => ctx.open(mode, m, key) : undefined,
		editor: token ? <ComposePane key={token} token={token} back={() => show(undefined)} /> : null,
	};
}

export function ComposeHost({
	workspace,
	thing,
	held,
	children,
	detached,
}: Account & { held: Held; children: ReactNode; detached?: string }) {
	const host = useHost(),
		side = useSessionSide();
	const [local, show] = useState<string>();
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
		if (!slotOf(host, copies, id).read()) slotOf(host, reference, id).set({ workspace, thing });
		if (side) side.open(pane, id);
		else show(id);
	}
	const scope = JSON.stringify([workspace, thing, side?.area, detached]);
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
		<OpenCompose.Provider value={held.can.compose ? { open, scope, resume } : undefined}>
			{error && (
				<div className={s.failure} role="alert">
					{error}
				</div>
			)}
			{held.can.compose &&
				unsaved
					.filter((id) => id !== local)
					.map((id) => (
						<div key={id} className={s.failure}>
							Draft not saved.{" "}
							<button type="button" onClick={() => resume(id)}>
								Reopen unsaved draft
							</button>
						</div>
					))}
			<div style={{ display: local ? "none" : "contents" }}>{children}</div>
			{local && <ComposePane token={local} back={() => show(undefined)} />}
		</OpenCompose.Provider>
	);
}

export const composePart = sidePart({
	token: pane,
	title: messages.message("compose"),
	icon: EditSquareIcon,
	placement: "grouped",
	opens: "open",
	tabs: "each",
	keepMounted: true,
	route,
	tabName: ComposeName,
	component: ({ route }) => <ComposePane key={route.value} token={route.value} />,
});
function ComposeName({ value, onName }: SideTabNameProps<string | undefined>) {
	const [item] = usePageSlot(copies, value);
	if (!item) return null;
	return <Title {...item} onName={onName} />;
}
function Title({
	workspace,
	thing,
	draft,
	onName,
}: Account & { draft: Draft; onName: (name: string | undefined) => void }) {
	const hold = useThing(Mailbox, workspace, thing, ["ready"]);
	const allowed = hold.kind === "ready" && !!hold.held.can.compose && hold.held.data.ready;
	useEffect(
		() => onName(allowed ? draft.subject.trim().slice(0, 160) || undefined : undefined),
		[allowed, draft.subject, onName],
	);
	return null;
}
function ComposePane({ token, back }: { token: string | undefined; back?: () => void }) {
	const [item] = usePageSlot(copies, token);
	const [ref] = usePageSlot(reference, token);
	const tabs = useSessionTabs();
	const account = item ?? ref;
	if (!token || !account)
		return (
			<p className={s.hint}>
				Draft no longer available.{" "}
				{back && (
					<button type="button" onClick={back}>
						Back to mail
					</button>
				)}
			</p>
		);
	function close() {
		if (back) return back();
		const tab = tabs?.views.find((v) => v.pane === `side:${pane.part}/${token}`);
		if (tab) tabs?.close([tab.pane]);
	}
	return (
		<GrantedComposer
			key={token}
			workspace={account.workspace}
			thing={account.thing}
			id={token}
			back={back}
			close={close}
		/>
	);
}
function GrantedComposer(props: Account & { id: string; back?: (() => void) | undefined; close: () => void }) {
	const hold = useThing(Mailbox, props.workspace, props.thing, ["ready"]);
	if (hold.kind === "loading") return <p className={s.hint}>Opening…</p>;
	if (hold.kind !== "ready" || !hold.held.data.ready || !hold.held.can.compose)
		return <p className={s.hint}>Mailbox unavailable.</p>;
	return <DraftEditor {...props} held={hold.held} />;
}
