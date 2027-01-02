import {
	DescriptionIcon,
	EditSquareIcon,
	InboxIcon,
	plugin,
	slotOf,
	useHost,
	useMessages,
	useNarrowViewport,
	usePageSlot,
} from "@earendil-works/pi-roam/v1/web";
import {
	applyPaneEdit,
	closePanes,
	groupOf,
	keepPane,
	openPane,
	openPending,
	type Pane,
	type PaneId,
	PaneLayout,
	type PaneNode,
	paneTree,
	usePaneShown,
} from "@earendil-works/pi-roam/v1/web/layout";
import { type ReactNode, useCallback } from "react";
import { filename, OpenAttachment, type Parts, Preview } from "./attachments.tsx";
import { ComposeHost } from "./compose-pane.tsx";
import { DraftEditor } from "./draft-edit.tsx";
import { scrollPosition } from "./layout.tsx";
import s from "./mail.module.css";
import { MailIcon } from "./mail-icon.tsx";
import { messages } from "./messages.ts";
import { Detail } from "./reader.tsx";
import type { MailView } from "./web.tsx";

export type OpenMessage = (id: string, threads: boolean, subject: string) => void;
type Tab =
	| { kind: "message"; pane: PaneId; id: string; threads: boolean; subject: string }
	| { kind: "draft"; pane: PaneId; subject: string }
	| { kind: "attachment"; pane: PaneId; message: Parts; index: number };
const main = "mail" as PaneId;
// Survive a host remount, not a page reload. No routes, browser storage or message bodies.
const layout = plugin("catherder.imap-mailboxes").pageSlot<{ tree: PaneNode; focused: PaneId; tabs: Tab[] }>(
	"mail-layout",
	{
		initial: { tree: paneTree([main]), focused: main, tabs: [] },
	},
);

export function MailLayout({
	poll,
	children,
	...mailbox
}: MailView & {
	poll: () => Promise<void>;
	children: (open: OpenMessage, scope: string, autoRead: boolean) => ReactNode;
}) {
	const { held, workspace, thing, status } = mailbox;
	const host = useHost();
	const scope = JSON.stringify([workspace, thing]);
	const [{ tree, tabs, focused }, set] = usePageSlot(layout, scope);
	// Inside PaneLayout, usePaneShown describes the inner tab, not the outer mailbox.
	const autoRead = usePaneShown() && !!held.can.organize && !!status && !status.phase;
	const narrow = useNarrowViewport();
	const { t } = useMessages(messages);
	function open(tab: Tab) {
		set((old) => {
			const { pane } = tab;
			// Use an existing split for reading, but never create one just by opening mail.
			const tree =
				tab.kind === "message" && old.tree.kind === "split"
					? openPane(old.tree, pane, main)
					: keepPane(openPending(old.tree, pane, groupOf(old.tree, main)!.paneGroup).tree, pane);
			const tabs = old.tabs.filter((t) => t.pane !== pane);
			return { tree, focused: pane, tabs: [...tabs, tab] };
		});
	}
	function message(id: string, threads: boolean, subject: string) {
		const existing = tabs.find((t) => t.kind === "message" && t.id === id && t.threads === threads);
		open(existing ?? { kind: "message", pane: crypto.randomUUID() as PaneId, id, threads, subject });
	}
	function attachment({ id, files }: Parts, index: number) {
		open({ kind: "attachment", pane: "attachment" as PaneId, message: { id, files }, index });
	}
	function draft(id: string) {
		open(tabs.find((t) => t.pane === id) ?? { kind: "draft", pane: id as PaneId, subject: "" });
	}
	const rename = useCallback(
		(id: string, subject: string) => {
			set((old) => ({
				...old,
				tabs: old.tabs.map((t) => (t.kind === "draft" && t.pane === id ? { ...t, subject } : t)),
			}));
		},
		[set],
	);
	function close(ids: readonly PaneId[]) {
		const closed = ids.filter((id) => id !== main);
		for (const tab of tabs) {
			if (tab.kind === "message" && closed.includes(tab.pane)) slotOf(host, scrollPosition, tab.pane).remove();
		}
		set((old) => {
			const { tree, focus } = closePanes(old.tree, closed, old.focused);
			return { tree, focused: focus ?? main, tabs: old.tabs.filter((t) => !closed.includes(t.pane)) };
		});
	}
	const panes: Pane[] = [
		{
			pane: main,
			title: t("view"),
			icon: InboxIcon,
			closable: false,
			keepMounted: true,
			content: children(message, scope, autoRead),
		},
	];
	for (const tab of tabs) {
		const { pane } = tab;
		if (tab.kind === "message") {
			panes.push({
				pane,
				title: tab.subject || "(No subject)",
				icon: MailIcon,
				closable: true,
				keepMounted: true,
				content: (
					<section className={s.shell}>
						<Detail held={held} id={tab.id} threads={tab.threads} poll={poll} autoRead={autoRead} place={pane} />
					</section>
				),
			});
		} else if (tab.kind === "attachment") {
			panes.push({
				pane,
				title: filename(tab.message.files[tab.index]) || t("attachment"),
				icon: DescriptionIcon,
				closable: true,
				content: (
					<Preview
						key={tab.message.id}
						held={held}
						message={tab.message}
						index={tab.index}
						docked
						select={(index) => attachment(tab.message, index)}
						close={() => close([pane])}
					/>
				),
			});
		} else if (held.can.compose) {
			panes.push({
				pane,
				title: tab.subject || t("compose"),
				icon: EditSquareIcon,
				closable: true,
				keepMounted: true,
				content: <DraftEditor {...mailbox} rename={rename} id={pane} close={() => close([pane])} />,
			});
		}
	}
	return (
		<div className={s.layout} data-single={panes.length === 1 || undefined}>
			<ComposeHost {...mailbox} show={draft}>
				<OpenAttachment.Provider value={narrow ? undefined : attachment}>
					<PaneLayout
						panes={panes}
						tree={tree}
						focused={focused}
						onClose={close}
						onChange={(edit) => set((old) => ({ ...old, tree: applyPaneEdit(old.tree, edit) }))}
						onFocus={(focused) => set((old) => ({ ...old, focused }))}
					/>
				</OpenAttachment.Provider>
			</ComposeHost>
		</div>
	);
}
