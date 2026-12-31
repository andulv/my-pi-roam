// What the Coding app's main area shows, as far as a pin can be of it, and the way to show a session's view there.
import type { SessionId, ThingId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { CodingApp } from "@earendil-works/pi-roam/v1/coding";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { type Links, type SidePartToken, usePageView } from "@earendil-works/pi-roam/v1/web";
import { type PageShown, useDrawnPage } from "@earendil-works/pi-roam/v1/web/kit";
import type { PaneId } from "@earendil-works/pi-roam/v1/web/layout";
import type { SessionPart } from "@earendil-works/pi-roam/v1/web/transcript";
import { sessionPane, thingPane } from "./pins.ts";

/** The Coding app's own segments of an address: a session's view, and the screens that are not the target's content. */
const SIDE = "~side";
const THING = "~thing";
const OTHER_SCREENS = ["~settings", "~inbox", "~new"];

export type MainShows =
	| { readonly kind: "session"; readonly pane: PaneId; readonly session: SessionId }
	| {
			readonly kind: "thing";
			readonly pane: PaneId;
			readonly thing: ThingId;
			readonly workspace: WorkspaceId;
			readonly piece: readonly string[];
	  };

/** Read from the page still drawn, not the address: a pane never shows in both places while the next one loads. */
export function useMainShows(): MainShows | undefined {
	return mainShows(useDrawnPage(usePageView()));
}

function mainShows(page: PageShown): MainShows | undefined {
	if (page.kind !== "app" || page.app.id !== CodingApp || page.target === undefined) return undefined;
	const { target, piece } = page;
	if (OTHER_SCREENS.includes(piece[0] ?? "")) return undefined;
	if (target.kind === "thing")
		return {
			kind: "thing",
			pane: thingPane(target.thing),
			thing: target.thing,
			workspace: target.workspace,
			piece,
		};
	if (target.kind !== "workspace" || page.path.at(-1)?.kind !== SessionWorkspace.name) return undefined;
	const session = target.workspace as unknown as SessionId;
	return { kind: "session", pane: sessionPane(session), session };
}

/** The piece of a view open in a session's area where the address `piece` is at that view, else none. */
export function pieceAt(piece: readonly string[], kind: "thing" | "part", id: string): readonly string[] {
	return piece[0] === (kind === "thing" ? THING : SIDE) && piece[1] === id ? piece.slice(2) : [];
}

type SideEntry = Extract<SessionPart, { readonly slot: "side" }>;

export function sideEntry(parts: readonly SessionPart[] | undefined, part: string): SideEntry | undefined {
	return parts?.find((each): each is SideEntry => each.slot === "side" && each.part === part);
}

/** Shows `target`, a side view or a thing, in `session`'s own area: in the main area, beside the pinned panes. */
export function openInMain(
	links: Links,
	parts: readonly SessionPart[] | undefined,
	session: SessionId,
	target: SidePartToken<unknown> | ThingId,
	value: unknown,
): void {
	const place = { kind: "workspace", workspace: session as unknown as WorkspaceId } as const;
	const open = (piece: readonly string[]) => links.open(place, { kind: "app", app: CodingApp, piece });
	const entry = typeof target === "string" ? undefined : sideEntry(parts, target.part);
	if (typeof target === "string") open([THING, target]);
	else if (entry !== undefined) open([SIDE, entry.part, ...(value === undefined ? [] : entry.pieceOf(value))]);
}
