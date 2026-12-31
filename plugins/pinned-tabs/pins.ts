// What is pinned and where: plain data and pure functions. A pin is a chat, a thing (a mailbox, a document, a Drive
// account) or one of a session's side views (its terminals, its browser). The pinned panes stand in one tree of their
// own, the layout plugin's, beside whatever the page shows.
import type { SessionId, ThingId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import {
	activatePane,
	closePanes,
	groupOf,
	groupsOf,
	keepPanes,
	openPane,
	type PaneId,
	type PaneNode,
	panesOf,
	paneTree,
	parsePaneTree,
	splitPane,
} from "@earendil-works/pi-roam/v1/web/layout";

export type Pin =
	| { readonly kind: "session"; readonly session: SessionId }
	/** `from`: the place it was pinned at, where it is seen from if its own place doesn't let the reader in. */
	| {
			readonly kind: "thing";
			readonly thing: ThingId;
			readonly from: WorkspaceId;
			readonly piece: readonly string[];
	  }
	| {
			readonly kind: "part";
			readonly session: SessionId;
			readonly part: string;
			readonly piece: readonly string[];
	  };

export type Side = "start" | "end";

/** The pinned panes: the side of the page they are on, their share of its width, and their tree (`null`: none). */
export type Pinned = {
	readonly side: Side;
	readonly share: number;
	readonly tree: PaneNode | null;
	readonly pins: Readonly<Record<PaneId, Pin>>;
};

export const NOTHING: Pinned = { side: "start", share: 0.5, tree: null, pins: {} };

const SHARE = { min: 0.2, max: 0.8 } as const;
/** So many stand one below the other; one more joins the last as a tab. */
const STACKED = 2;

export function clampShare(share: number): number {
	return Math.min(SHARE.max, Math.max(SHARE.min, share));
}

/** A thing's id is the one a session's area gives its tab, so plugins styling that tab reach this one too. */
export function sessionPane(session: SessionId): PaneId {
	return `session:${session}` as PaneId;
}
export function thingPane(thing: ThingId): PaneId {
	return `thing:${thing}` as PaneId;
}
/** `view`: what names the view in its session's area, its part and for one with a tab per piece that piece. */
export function partPane(session: SessionId, view: string): PaneId {
	return `part:${session}/${view}` as PaneId;
}

export function entriesOf(pinned: Pinned): [PaneId, Pin][] {
	return Object.entries(pinned.pins) as [PaneId, Pin][];
}

/**
 * `pinned` with `pin` as pane `pane`. The first one decides the side: a chat stands at the start, as it does in a
 * session, anything else at the end. The second goes below it, so both stay in view.
 */
export function pinPane(pinned: Pinned, pane: PaneId, pin: Pin): Pinned {
	const pins = { ...pinned.pins, [pane]: pin };
	const { tree } = pinned;
	if (tree === null)
		return { ...pinned, side: pin.kind === "session" ? "start" : "end", pins, tree: paneTree([pane]) };
	if (groupOf(tree, pane) !== undefined) return { ...pinned, pins, tree: activatePane(tree, pane) };
	const groups = groupsOf(tree);
	if (groups.length >= STACKED) return { ...pinned, pins, tree: openPane(tree, pane, groups[0]!.tabs[0]) };
	const [only] = groups;
	const split = splitPane(openPane(tree, pane), pane, only!.paneGroup, "bottom");
	return { ...pinned, pins, tree: only!.active === null ? split : activatePane(split, only!.active) };
}

export function unpinPanes(pinned: Pinned, panes: readonly PaneId[]): Pinned {
	if (pinned.tree === null || !panes.some((pane) => pinned.pins[pane] !== undefined)) return pinned;
	const { tree } = closePanes(pinned.tree, panes, undefined);
	const pins = Object.fromEntries(entriesOf(pinned).filter(([pane]) => !panes.includes(pane)));
	return { ...pinned, pins, tree: panesOf(tree).length === 0 ? null : tree };
}

/** `pinned` with the view `pane` at `piece`: where it is inside itself (an opened message, a folder). */
export function atPiece(pinned: Pinned, pane: PaneId, piece: readonly string[]): Pinned {
	const pin = pinned.pins[pane];
	if (pin === undefined || pin.kind === "session" || samePiece(pin.piece, piece)) return pinned;
	return { ...pinned, pins: { ...pinned.pins, [pane]: { ...pin, piece } } };
}

function samePiece(a: readonly string[], b: readonly string[]): boolean {
	return a.length === b.length && a.every((segment, at) => segment === b[at]);
}

/** Read back from the browser's storage, which holds whatever any version wrote; `undefined`: nothing usable. */
export function parsePinned(value: unknown): Pinned | undefined {
	if (typeof value !== "object" || value === null) return undefined;
	const { side, share, tree, pins } = value as Record<string, unknown>;
	const read: Record<PaneId, Pin> = {};
	if (typeof pins === "object" && pins !== null)
		for (const [pane, stored] of Object.entries(pins)) {
			const pin = parsePin(stored);
			if (pin !== undefined) read[pane as PaneId] = pin;
		}
	const parsed = tree === null ? undefined : parsePaneTree(tree);
	const kept = parsed === undefined ? null : keepPanes(parsed, (pane) => Object.hasOwn(read, pane));
	const shown = new Set(kept === null ? [] : panesOf(kept));
	return {
		side: side === "end" ? "end" : "start",
		share: typeof share === "number" && Number.isFinite(share) ? clampShare(share) : NOTHING.share,
		tree: shown.size === 0 ? null : kept,
		pins: Object.fromEntries(Object.entries(read).filter(([pane]) => shown.has(pane as PaneId))),
	};
}

function parsePin(value: unknown): Pin | undefined {
	if (typeof value !== "object" || value === null) return undefined;
	const { kind, session, thing, from, part, piece } = value as Record<string, unknown>;
	if (kind === "session") return isId(session) ? { kind, session: session as SessionId } : undefined;
	if (!Array.isArray(piece) || !piece.every((segment) => typeof segment === "string")) return undefined;
	if (kind === "thing" && isId(thing) && isId(from))
		return { kind, thing: thing as ThingId, from: from as WorkspaceId, piece };
	if (kind === "part" && isId(session) && isId(part)) return { kind, session: session as SessionId, part, piece };
	return undefined;
}

function isId(value: unknown): value is string {
	return typeof value === "string" && value !== "";
}
