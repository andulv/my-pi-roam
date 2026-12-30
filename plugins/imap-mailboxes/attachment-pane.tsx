import type { IdOf, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { DescriptionIcon, plugin, useNarrowViewport, usePageSlot, useThing } from "@earendil-works/pi-roam/v1/web";
import { sidePart, useSessionSide } from "@earendil-works/pi-roam/v1/web/transcript";
import { type ReactNode, useState } from "react";
import s from "./attachments.module.css";
import { OpenAttachment, type Parts, Preview } from "./attachments.tsx";
import { Mailbox } from "./contract.ts";
import { messages } from "./messages.ts";
import type { Held } from "./web.tsx";

type Account = { workspace: WorkspaceId; thing: IdOf<typeof Mailbox> };
type Selection = { message: Parts; index: number };
const mail = plugin("catherder.imap-mailboxes");
const pane = mail.sidePart<undefined>("attachment");
// A session gets one reusable preview. Only its generic tab persists; never put
// filenames, message IDs or attachment bytes in the route or stored layout.
const selected = mail.pageSlot<(Account & Selection) | undefined>("attachment-selection", { initial: undefined });

export const attachmentPart = sidePart({
	token: pane,
	title: messages.message("attachment"),
	icon: DescriptionIcon,
	placement: "grouped",
	opens: "open",
	component: SessionPreview,
});

export function AttachmentHost({ workspace, thing, held, children }: Account & { held: Held; children: ReactNode }) {
	const side = useSessionSide();
	const narrow = useNarrowViewport();
	const [, show] = usePageSlot(selected, side?.area);
	const [local, setLocal] = useState<Selection>();
	function open({ id, files }: Parts, index: number) {
		const message = { id, files };
		if (!side) {
			setLocal({ message, index });
			return;
		}
		show({ workspace, thing, message, index });
		side.open(pane);
	}
	const split = !side && !narrow && local;
	return (
		<OpenAttachment.Provider value={narrow ? undefined : open}>
			<div className={split ? s.split : s.host}>
				{children}
				{split && (
					<aside className={s.local} aria-label="Attachment preview">
						<Preview
							key={split.message.id}
							held={held}
							{...split}
							docked
							select={(index) => setLocal({ ...split, index })}
							close={() => setLocal(undefined)}
						/>
					</aside>
				)}
			</div>
		</OpenAttachment.Provider>
	);
}

function SessionPreview() {
	const side = useSessionSide();
	const [selection, show] = usePageSlot(selected, side?.area);
	if (!selection) return <p className={s.note}>Choose an attachment in Mail to preview it here.</p>;
	return (
		<MailboxPreview
			key={JSON.stringify([selection.workspace, selection.thing, selection.message.id])}
			{...selection}
			select={(index) => show({ ...selection, index })}
		/>
	);
}

function MailboxPreview({
	workspace,
	thing,
	message,
	index,
	select,
}: Account & Selection & { select: (index: number) => void }) {
	// The original email can be closed while the pane stays open. Follow the same
	// mailbox grant independently, and unmount the preview if access is revoked.
	const hold = useThing(Mailbox, workspace, thing, ["ready"]);
	if (hold.kind === "loading") return <p className={s.note}>Opening…</p>;
	if (hold.kind !== "ready" || !hold.held.data.ready || !hold.held.can.read)
		return <p className={s.note}>Mailbox unavailable.</p>;
	return <Preview held={hold.held} {...{ message, index, select }} docked />;
}
