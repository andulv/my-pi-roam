// The ways to pin besides the pushpin on a session's tab: the commands, the sidebar's row menus, and for a page of its
// own a pushpin in the title bar. "Pin" alone is the sidebar's own word for its Pinned list, so these say Keep in view.
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { type Command, KeepOffIcon, useCommand, useRegistry, ViewColumn2Icon } from "@earendil-works/pi-roam/v1/web";
import { TitleBarItem } from "@earendil-works/pi-roam/v1/web/chrome";
import type { RailAction, RailRow } from "@earendil-works/pi-roam/v1/web/coding";
import { ThingPages, useViewOrder } from "@earendil-works/pi-roam/v1/web/kit";
import type { PaneId } from "@earendil-works/pi-roam/v1/web/layout";
import { useEffect, useMemo, useSyncExternalStore } from "react";
import type { MainShows } from "./main-shows.ts";
import { messages } from "./messages.ts";
import { PinButton } from "./pin-button.tsx";
import { atPiece, type Pin, type Pinned, sessionPane, thingPane } from "./pins.ts";
import { pinnedTabsPlugin } from "./plugin.ts";
import { rowPins, shownTab } from "./shared.ts";
import type { PinActs } from "./slots.ts";

export const KeepInView: Command = {
	id: pinnedTabsPlugin.id("keep-in-view"),
	title: messages.message("keep"),
	icon: ViewColumn2Icon,
	keys: ["mod+; p"],
};
export const StopKeeping: Command = {
	id: pinnedTabsPlugin.id("stop-keeping-in-view"),
	title: messages.message("unpin"),
	icon: KeepOffIcon,
	keys: ["mod+; p"],
};

const rowAction = (id: string, title: "keep" | "unpin", icon: typeof ViewColumn2Icon, pinned: boolean): RailAction => ({
	id: pinnedTabsPlugin.id(id),
	title: messages.message(title),
	order: 12,
	icon,
	appliesTo: (row) => rowPins.read()?.(row)?.pinned === pinned,
	run: async (row) => rowPins.read()?.(row)?.toggle(),
});
export const ROW_ACTIONS: readonly RailAction[] = [
	rowAction("row-keep", "keep", ViewColumn2Icon, false),
	rowAction("row-unpin", "unpin", KeepOffIcon, true),
];

/** While the main area shows a pinned thing, the pin keeps up with where the person is in it. */
export function usePieceOfMain(main: MainShows | undefined, pinned: Pinned, acts: PinActs): void {
	useEffect(() => {
		if (main?.kind !== "thing" || pinned.pins[main.pane] === undefined || !acts.ready()) return;
		acts.change((now) => atPiece(now, main.pane, main.piece));
	}, [main, pinned, acts]);
}

/** What the sidebar's row menus pin: a chat, or a thing with a view of its own. */
export function useRowPins(pinned: Pinned, acts: PinActs): void {
	const pages = useRegistry(ThingPages);
	useEffect(() => {
		const pinOf = (row: RailRow): readonly [PaneId, Pin] | undefined => {
			if (row.kind === "thing") {
				if (!row.letIn || row.hidden || !((pages?.get(row.thingKind)?.value.views.length ?? 0) > 0))
					return undefined;
				return [thingPane(row.thing), { kind: "thing", thing: row.thing, from: row.workspace, piece: [] }];
			}
			if (row.workspaceKind !== SessionWorkspace.name || row.presence.kind !== "present") return undefined;
			const session = row.workspace as unknown as Extract<Pin, { kind: "session" }>["session"];
			return [sessionPane(session), { kind: "session", session }];
		};
		const answer = (row: RailRow) => {
			const made = pinOf(row);
			if (made === undefined) return undefined;
			const [pane, pin] = made;
			const isPinned = pinned.pins[pane] !== undefined;
			return { pinned: isPinned, toggle: () => (isPinned ? acts.unpin([pane]) : acts.pin(pane, pin)) };
		};
		return rowPins.tell(answer);
	}, [pinned, acts, pages]);
}

/** The commands act on the tab in use of the session shown; on a page of its own, on that page (`PagePin`). */
export function PinCommands() {
	const shown = useSyncExternalStore(shownTab.subscribe, shownTab.read);
	// One at a time: they share a key.
	useCommand(KeepInView, shown?.pinned === false ? shown.toggle : undefined);
	useCommand(StopKeeping, shown?.pinned === true ? shown.toggle : undefined);
	return null;
}

/** A page of its own (a mailbox, a document) has no tab: its pushpin is in the title bar. */
export function PagePin({
	main,
	pinned,
	acts,
}: {
	readonly main: Extract<MainShows, { kind: "thing" }>;
	readonly pinned: Pinned;
	readonly acts: PinActs;
}) {
	const { thing, workspace, pane, piece } = main;
	const target = useMemo(() => ({ kind: "thing", workspace, thing }) as const, [workspace, thing]);
	const isPinned = pinned.pins[pane] !== undefined;
	const toggle = () =>
		isPinned ? acts.unpin([pane]) : acts.pin(pane, { kind: "thing", thing, from: workspace, piece });
	const has = useViewOrder(target, { where: "tab" }).kind === "view";
	useCommand(KeepInView, has && !isPinned ? toggle : undefined);
	useCommand(StopKeeping, isPinned ? toggle : undefined);
	return has || isPinned ? (
		<TitleBarItem id={pinnedTabsPlugin.id("page-pin")}>
			<PinButton bar onToggle={toggle} pinned={isPinned} />
		</TitleBarItem>
	) : null;
}
