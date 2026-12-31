import { bool, nullable, obj, type Static, str, WorkspaceId } from "@earendil-works/pi-roam/v1";
import {
	plugin,
	type RouteShape,
	slotOf,
	useAction,
	useHost,
	useLinks,
	usePageSlot,
	useThing,
} from "@earendil-works/pi-roam/v1/web";
import { type SideTabNameProps, sidePart, useSessionSide } from "@earendil-works/pi-roam/v1/web/transcript";
import { useCallback, useEffect, useState } from "react";
import { AttachmentHost } from "./attachment-pane.tsx";
import { ComposeHost } from "./compose-pane.tsx";
import { Mailbox, MailboxId, Reader } from "./contract.ts";
import s from "./mail.module.css";
import { MailIcon } from "./mail-icon.tsx";
import { messages } from "./messages.ts";
import { Detail } from "./reader.tsx";
import type { Held } from "./web.tsx";

const mail = plugin("catherder.imap-mailboxes");
const pane = mail.sidePart<string | undefined>("message");
// Only an opaque key goes into the URL and pane layout. The original reference
// is scoped to this person and browser. Never persist subjects, bodies or files.
const Reference = obj({ workspace: WorkspaceId, thing: MailboxId, id: str({ min: 1, max: 4096 }), threads: bool() });
type Reference = Static<typeof Reference>;
const reference = mail.pageSlot<Reference | null>("message-reference", {
	initial: null,
	stored: { version: 1, schema: nullable(Reference) },
});
const subject = mail.pageSlot<string | undefined>("message-subject", { initial: undefined });
const openKey = mail.pageSlot<string | undefined>("message-key", { initial: undefined });
export const mailRoute: RouteShape<string | undefined> = {
	parse: (segments) => {
		if (!segments.length) return { value: undefined, inner: [] };
		const [kind, key, ...inner] = segments;
		if (kind !== "message" || !key || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(key)) return undefined;
		return { value: key, inner };
	},
	format: (key) => (key ? ["message", key] : []),
};

function identity({ workspace, thing, id, threads }: Reference) {
	return JSON.stringify([workspace, thing, id, threads]);
}
export function useOpenMessage({ workspace, thing }: Pick<Reference, "workspace" | "thing">) {
	const host = useHost(),
		side = useSessionSide(),
		links = useLinks();
	const [error, fail] = useState("");
	function open(id: string, threads: boolean) {
		const ref = { workspace, thing, id, threads };
		const index = slotOf(host, openKey, identity(ref));
		const key = index.read() ?? crypto.randomUUID();
		index.set(key);
		const saved = slotOf(host, reference, key).set(ref);
		fail("");
		if (side) side.open(pane, key);
		else if (saved) {
			const href = links.href(
				{ kind: "thing", workspace, thing },
				{ kind: "view", view: Reader, piece: mailRoute.format(key) },
			);
			window.open(href, "_blank", "noopener,noreferrer");
		} else {
			fail("Cannot open a separate tab without browser storage.");
			return;
		}
	}
	return { open, error, label: side ? "Open in new pane" : "Open in new tab" };
}
export type OpenMessage = ReturnType<typeof useOpenMessage>;

export const messagePart = sidePart({
	token: pane,
	title: messages.message("message"),
	icon: MailIcon,
	placement: "grouped",
	opens: "open",
	tabs: "each",
	route: mailRoute,
	tabName: TabName,
	component: ({ route }) => <MessagePane token={route.value} />,
});
function TabName({ value, onName }: SideTabNameProps<string | undefined>) {
	const [ref] = usePageSlot(reference, value);
	if (!ref || !value) return null;
	return <GrantedTitle source={ref} token={value} onName={onName} />;
}
// Tabs outlive their unmounted readers. Do not leave a subject on a hidden
// tab if the mailbox grant goes away. Restore tab identity after a reload.
function GrantedTitle({
	source,
	token,
	onName,
}: {
	source: Reference;
	token: string;
	onName: (title: string | undefined) => void;
}) {
	const hold = useThing(Mailbox, source.workspace, source.thing, ["ready"]);
	const [title] = usePageSlot(subject, token);
	const [, remember] = usePageSlot(openKey, identity(source));
	const allowed = hold.kind === "ready" && hold.held.data.ready && !!hold.held.can.read;
	useEffect(() => {
		remember(token);
	}, [remember, token]);
	useEffect(() => onName(allowed ? title : undefined), [title, allowed, onName]);
	return null;
}
export function MessagePane({ token, account }: { token?: string; account?: Pick<Reference, "workspace" | "thing"> }) {
	const [ref] = usePageSlot(reference, token);
	if (!ref || !token || (account && (account.thing !== ref.thing || account.workspace !== ref.workspace)))
		return <p className={s.hint}>Message reference unavailable. Open the message again from Mail.</p>;
	return <MailboxReader key={token} token={token} source={ref} />;
}
function MailboxReader({ token, source }: { token: string; source: Reference }) {
	const { workspace, thing } = source;
	// The mailbox tab can close or navigate away. Hold the grant here instead.
	const hold = useThing(Mailbox, workspace, thing, ["ready"]);
	const [, title] = usePageSlot(subject, token);
	const held = hold.kind === "ready" && hold.held.data.ready && hold.held.can.read ? hold.held : undefined;
	useEffect(() => {
		if (!held) title(undefined);
	}, [held, title]);
	if (hold.kind === "loading") return <p className={s.hint}>Opening…</p>;
	if (!held) return <p className={s.hint}>Mailbox unavailable.</p>;
	return (
		<ComposeHost detached={token} {...{ workspace, thing, held }}>
			<AttachmentHost {...{ workspace, thing, held }}>
				<section className={s.shell}>
					<article className={`${s.reader} ${s.detached}`}>
						<IndependentDetail held={held} source={source} title={title} />
					</article>
				</section>
			</AttachmentHost>
		</ComposeHost>
	);
}
function IndependentDetail({
	held,
	source: { id, threads },
	title,
}: {
	held: Held;
	source: Reference;
	title: (value: string | undefined) => void;
}) {
	const { overlap } = useAction(held);
	const [autoRead, enable] = useState(false);
	const [syncing, busy] = useState(false);
	const read = held.can.read!,
		organize = held.can.organize;
	const poll = useCallback(async () => {
		if (!organize) return;
		const r = await overlap((ctx) => read.status({}, ctx));
		enable(r.kind === "done" && r.value.organizing && !r.value.phase);
		busy(r.kind === "done" && r.value.organizing && !!r.value.phase);
	}, [read, organize, overlap]);
	useEffect(() => {
		void poll();
	}, [poll]);
	useEffect(() => {
		if (!syncing) return;
		const timer = setInterval(() => void poll(), 2000);
		return () => clearInterval(timer);
	}, [syncing, poll]);
	return <Detail {...{ held, id, threads, poll, autoRead }} title={title} />;
}
