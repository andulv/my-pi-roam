import type { IdOf, WorkspaceId } from "@earendil-works/pi-roam/v1";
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
import { type SideTabNameProps, sidePart, useSessionSide } from "@earendil-works/pi-roam/v1/web/transcript";
import { createContext, type ReactNode, useContext, useEffect, useState } from "react";
import { type ComposeMode, prepareCompose } from "./compose-model.ts";
import { Composer, type ComposerProps, type Draft, quoteMessage } from "./composer.tsx";
import { type Letter, Mailbox } from "./contract.ts";
import s from "./mail.module.css";
import { messages } from "./messages.ts";
import type { Held } from "./web.tsx";

type Account = { workspace: WorkspaceId; thing: IdOf<typeof Mailbox> };
const mail = plugin("catherder.imap-mailboxes");
const pane = mail.sidePart<string | undefined>("compose");
// Volatile, not a stored slot: only a random tab key can reach the URL or layout.
const drafts = mail.pageSlot<(Account & { draft: Draft }) | undefined>("compose-preview", { initial: undefined });
const route: RouteShape<string | undefined> = {
	parse: ([key, ...inner]) =>
		!key || /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(key) ? { value: key, inner } : undefined,
	format: (key) => (key ? [key] : []),
};
type Target = { id: string; thread: boolean };
type Open = (mode: ComposeMode, source?: Letter | Target, inReader?: (token: string) => void) => void;
const OpenCompose = createContext<{ open: Open; scope: string } | undefined>(undefined);
export function useCompose() {
	return useContext(OpenCompose)?.open;
}

// Keep an in-place edit with its reader when browsing another row or tab.
// A detached message and a list preview of it are distinct readers.
const inline = mail.pageSlot<string | undefined>("reader-edit", { initial: undefined });
export function useReaderCompose(id: string, threads: boolean) {
	const ctx = useContext(OpenCompose);
	const [token, show] = usePageSlot(inline, JSON.stringify([ctx?.scope, id, threads]));
	return {
		edit: ctx ? (mode: ComposeMode, m: Letter) => ctx.open(mode, m, show) : undefined,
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
	const scope = JSON.stringify([workspace, thing, side?.area, detached]);
	async function open(mode: ComposeMode, source?: Letter | Target, inReader?: (token: string) => void) {
		const read = held.can.read;
		if (!read || pending) return;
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
		slotOf(host, drafts, key).set({ workspace, thing, draft });
		if (inReader) inReader(key);
		else if (side) side.open(pane, key);
		else show(key);
	}
	return (
		<OpenCompose.Provider value={{ open, scope }}>
			{error && (
				<div className={s.failure} role="alert">
					{error}
				</div>
			)}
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
	const [item] = usePageSlot(drafts, value);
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
	const allowed = hold.kind === "ready" && !!hold.held.can.read && hold.held.data.ready;
	useEffect(
		() => onName(allowed ? draft.subject.trim().slice(0, 160) || undefined : undefined),
		[allowed, draft.subject, onName],
	);
	return null;
}
function ComposePane({ token, back }: { token: string | undefined; back?: () => void }) {
	const [item, set] = usePageSlot(drafts, token);
	if (!item || !token)
		return <p className={s.hint}>This unsaved message is no longer available. Start a new one from Mail.</p>;
	return (
		<GrantedComposer
			{...item}
			update={(patch) =>
				set((current) => (current ? { ...current, draft: { ...current.draft, ...patch } } : undefined))
			}
			back={
				back
					? () => {
							set(undefined);
							back();
						}
					: undefined
			}
		/>
	);
}
function GrantedComposer({ workspace, thing, ...props }: Account & Omit<ComposerProps, "held">) {
	const hold = useThing(Mailbox, workspace, thing, ["ready"]);
	if (hold.kind === "loading") return <p className={s.hint}>Opening…</p>;
	if (hold.kind !== "ready" || !hold.held.data.ready || !hold.held.can.read)
		return <p className={s.hint}>Mailbox unavailable.</p>;
	return <Composer {...props} held={hold.held} />;
}
