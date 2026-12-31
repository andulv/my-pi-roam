// In a session shown in the main area: a pushpin on each of its tabs, and while its chat is pinned, content picked in
// the sidebar opening beside it, in the session's own area, so the chat never moves. It is mounted with the message
// field, the one place inside a session's area a plugin may add to: no field (a read-only session, a chat tab hidden
// behind another), no pushpins on its tabs.
import type { SessionId, ThingId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { useNarrowViewport, useRegistry, useThings } from "@earendil-works/pi-roam/v1/web";
import { type SessionTab, type SessionTabs, useSessionTabs } from "@earendil-works/pi-roam/v1/web/coding";
import { ThingPages, useRoute } from "@earendil-works/pi-roam/v1/web/kit";
import type { PaneId } from "@earendil-works/pi-roam/v1/web/layout";
import {
	type ComposerButtonProps,
	SessionParts,
	type SessionSide,
	useSessionSide,
} from "@earendil-works/pi-roam/v1/web/transcript";
import { useEffect, useMemo, useRef, useState } from "react";
import { chatTab, previewClicks } from "./bridge.ts";
import { pieceAt, sideEntry } from "./main-shows.ts";
import { TabPins } from "./pin-button.tsx";
import { type Pin, partPane, sessionPane, thingPane } from "./pins.ts";
import { shownTab } from "./shared.ts";
import { usePinned } from "./slots.ts";

export function SessionPinsMount({ where }: ComposerButtonProps) {
	const tabs = useSessionTabs();
	const side = useSessionSide();
	const narrow = useNarrowViewport();
	// A chat in a pinned pane has no area around it: its pushpin is that pane's.
	if (tabs === undefined || side === undefined || !where.session || narrow) return null;
	return <SessionPins key={where.session} session={where.session} side={side} tabs={tabs} />;
}

function SessionPins({
	session,
	side,
	tabs,
}: {
	readonly session: SessionId;
	readonly side: SessionSide;
	readonly tabs: SessionTabs;
}) {
	const [pinned, acts] = usePinned();
	const route = useRoute();
	const parts = useRegistry(SessionParts);
	const at = route.kind === "target" ? route.piece : [];
	const pins = tabs.views.flatMap((tab) => {
		const made = pinOfTab(session, tab, at);
		if (made === undefined || (made.pin.kind === "part" && sideEntry(parts, made.pin.part) === undefined)) return [];
		const isPinned = pinned.pins[made.pane] !== undefined;
		const toggle = () => {
			if (isPinned) return acts.unpin([made.pane]);
			acts.pin(made.pane, made.pin);
			// It moves to the pinned panes. The chat stays: it is this page, and shows there once the page leaves it.
			if (tab.closable) tabs.close([tab.pane]);
		};
		return [{ pane: tab.pane, pinned: isPinned, toggle, shown: tab.shown }];
	});
	const shown = pins.find((pin) => pin.shown);
	const latest = useRef(shown);
	useEffect(() => {
		latest.current = shown;
	});
	const shownPane = shown?.pane;
	const shownPinned = shown?.pinned;
	useEffect(() => {
		if (shownPane === undefined || shownPinned === undefined) return;
		return shownTab.tell({ pinned: shownPinned, toggle: () => latest.current?.toggle() });
	}, [shownPane, shownPinned]);
	return (
		<>
			<TabPins tabs={pins} within={() => tabs.area.current} />
			<ContentBeside
				on={pinned.pins[sessionPane(session)] !== undefined}
				session={session}
				side={side}
				tabs={tabs}
			/>
		</>
	);
}

/** The pin of a tab of `session`'s area, whose pane ids are `thing:<id>` and `side:<part>[/<piece>…]`. */
function pinOfTab(
	session: SessionId,
	tab: SessionTab,
	at: readonly string[],
): { readonly pane: PaneId; readonly pin: Pin } | undefined {
	if (tab.kind === "transcript") return { pane: sessionPane(session), pin: { kind: "session", session } };
	const id = tab.pane.slice(tab.pane.indexOf(":") + 1);
	if (id === "") return undefined;
	if (tab.kind === "thing") {
		const thing = id as ThingId;
		const from = session as unknown as WorkspaceId;
		return { pane: thingPane(thing), pin: { kind: "thing", thing, from, piece: pieceAt(at, "thing", thing) } };
	}
	const [part, ...own] = id.split("/");
	const piece = own.length > 0 ? own.map(decodeURIComponent) : pieceAt(at, "part", part!);
	return { pane: partPane(session, id), pin: { kind: "part", session, part: part!, piece } };
}

/** Mounted before the chat is pinned, so the first click after that finds what it may open. */
function ContentBeside({
	on,
	session,
	side,
	tabs,
}: {
	/** Whether the chat is pinned. */
	readonly on: boolean;
	readonly session: SessionId;
	readonly side: SessionSide;
	readonly tabs: SessionTabs;
}) {
	const things = useThings(session);
	const pages = useRegistry(ThingPages);
	const [tab, setTab] = useState<HTMLElement | null>(null);
	useEffect(() => setTab(chatTab(tabs.area.current)), [tabs]);
	const items = useMemo(() => {
		if (things.kind !== "ready" || pages === undefined) return undefined;
		return new Set<ThingId>(
			things.rows.flatMap((row) =>
				row.letIn && !row.hidden && row.available && (pages.get(row.kind)?.value.views.length ?? 0) > 0
					? [row.thing]
					: [],
			),
		);
	}, [things, pages]);
	useEffect(() => {
		if (!on || tab === null || items === undefined) return;
		return previewClicks(tab, items, (thing) => side.open(thing, { pending: true }));
	}, [on, tab, items, side]);
	return null;
}
