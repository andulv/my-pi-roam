// What a pinned pane shows, and its tab's name. A chat is the session's own view, its messages and message field,
// without the side views open in its area: those are pinned one by one. What a pinned chat or side view opens (a file,
// a card's document, a subagent) shows in the session itself, in the main area: the pinned pane stays as it is.
import { type SessionId, type ThingId, ThingPlace, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { SessionView } from "@earendil-works/pi-roam/v1/transcript";
import {
	ErrorLine,
	HostedView,
	locatedThing,
	NotAvailable,
	type OnPiece,
	type SidePartToken,
	useHeld,
	useLinks,
	useLocate,
	useMessages,
	useMessageText,
	useRegistry,
	useWorkspace,
} from "@earendil-works/pi-roam/v1/web";
import type { PaneId } from "@earendil-works/pi-roam/v1/web/layout";
import { useMainConversation } from "@earendil-works/pi-roam/v1/web/sessions";
import { SubagentPane } from "@earendil-works/pi-roam/v1/web/subagents";
import {
	type OpenConversation,
	OpenConversationProvider,
	SessionParts,
	type SessionSide,
	SessionSideProvider,
	type SideOpenOptions,
} from "@earendil-works/pi-roam/v1/web/transcript";
import { memo, type ReactNode, useCallback, useEffect, useId, useMemo } from "react";
import { openInMain, sideEntry } from "./main-shows.ts";
import { messages } from "./messages.ts";
import styles from "./pins.module.css";
import type { Pin } from "./pins.ts";

type PinOf<K extends Pin["kind"]> = Extract<Pin, { readonly kind: K }>;

const NO_PIECE: readonly string[] = [];
const INFO = ["info"] as const;
const WORKSPACE = ["workspace"] as const;

export const PinContent = memo(function PinContent({
	pane,
	pin,
	onPiece,
}: {
	readonly pane: PaneId;
	readonly pin: Pin;
	readonly onPiece: (pane: PaneId, piece: readonly string[]) => void;
}) {
	const moved = useCallback<OnPiece>((piece) => onPiece(pane, piece), [onPiece, pane]);
	switch (pin.kind) {
		case "session":
			return <PinnedChat onPiece={moved} session={pin.session} />;
		case "thing":
			return <PinnedThing onPiece={moved} pin={pin} />;
		case "part":
			return <PinnedPart onPiece={moved} pin={pin} />;
	}
});

function PinnedChat({ session, onPiece }: { readonly session: SessionId; readonly onPiece: OnPiece }) {
	const target = useMemo(
		() => ({ kind: "workspace", workspace: session as unknown as WorkspaceId }) as const,
		[session],
	);
	return (
		<OpensInMain session={session}>
			<div className={styles.chat}>
				<HostedView onPiece={onPiece} piece={NO_PIECE} target={target} view={SessionView} />
			</div>
		</OpensInMain>
	);
}

function PinnedThing({ pin, onPiece }: { readonly pin: PinOf<"thing">; readonly onPiece: OnPiece }) {
	const at = useThingAt(pin.thing, pin.from);
	if (at.kind === "loading") return null;
	if (at.kind === "failed") return <ErrorLine text={at.error} />;
	if (at.kind === "unavailable") return <NotAvailable />;
	return (
		<div className={styles.view}>
			<HostedView
				onPiece={onPiece}
				piece={pin.piece}
				target={{ kind: "thing", workspace: at.workspace, thing: pin.thing }}
			/>
		</div>
	);
}

function PinnedPart({ pin, onPiece }: { readonly pin: PinOf<"part">; readonly onPiece: OnPiece }) {
	const { t } = useMessages(messages);
	const parts = useRegistry(SessionParts);
	const main = useMainConversation(pin.session);
	const entry = sideEntry(parts, pin.part);
	if (parts === undefined || main.kind === "loading") return null;
	if (main.kind === "failed") return <ErrorLine text={main.error} />;
	if (main.kind === "unavailable") return <NotAvailable />;
	if (entry === undefined) return <div className={styles.view}>{t("partGone")}</div>;
	return (
		<OpensInMain own={pin.part} onPiece={onPiece} session={pin.session}>
			<div className={styles.view}>
				<entry.component conversation={main.main} onPiece={onPiece} piece={pin.piece} session={pin.session} />
			</div>
		</OpensInMain>
	);
}

/** Gives what is drawn inside a session's opener: its views in the main area, itself (`own`) in place. */
function OpensInMain({
	session,
	own,
	onPiece,
	children,
}: {
	readonly session: SessionId;
	readonly own?: string;
	readonly onPiece?: OnPiece;
	readonly children: ReactNode;
}) {
	const links = useLinks();
	const parts = useRegistry(SessionParts);
	const main = useMainConversation(session);
	const conversation = main.kind === "ready" ? main.main : undefined;
	const area = useId();
	const side = useMemo<SessionSide>(
		() => ({
			area,
			open: (target: SidePartToken<unknown> | ThingId, value?: unknown, options?: SideOpenOptions) => {
				const isThing = typeof target === "string";
				// Shown without the focus is a view added in passing: never worth leaving what the main area shows.
				if ((isThing ? (value as SideOpenOptions | undefined) : options)?.focus === false) return;
				const entry = isThing ? undefined : sideEntry(parts, target.part);
				if (entry?.part === own && entry?.tabs === "one") {
					if (value !== undefined) onPiece?.(entry.pieceOf(value), "push");
				} else openInMain(links, parts, session, target, isThing ? undefined : value);
			},
		}),
		[area, links, parts, session, own, onPiece],
	);
	const open = useCallback<OpenConversation>(
		(asked) => {
			if (asked !== conversation) side.open(SubagentPane, asked);
		},
		[side, conversation],
	);
	return (
		<OpenConversationProvider value={open}>
			<SessionSideProvider value={side}>{children}</SessionSideProvider>
		</OpenConversationProvider>
	);
}

type ThingAt =
	| { readonly kind: "loading" }
	| { readonly kind: "unavailable" }
	| { readonly kind: "failed"; readonly error: string }
	| { readonly kind: "ready"; readonly workspace: WorkspaceId; readonly name: string };

/**
 * Where the reader sees `thing`, by a session area's rule: at its own place where they are let in there, else from
 * `from`. Followed, so a move or a lost role shows.
 */
function useThingAt(thing: ThingId, from: WorkspaceId): ThingAt {
	const place = useHeld(ThingPlace, { thing }, WORKSPACE);
	// A denied place answers no id.
	const home = place.kind === "ready" && place.held.data.workspace !== "" ? place.held.data.workspace : undefined;
	const atHome = useLocate(home === undefined ? undefined : { kind: "thing", workspace: home, thing });
	const homeRow = locatedThing(atHome);
	const usable = homeRow?.letIn === true && !homeRow.hidden;
	const asked = place.kind !== "loading" && (home === undefined || (atHome.kind !== "loading" && !usable));
	const atFrom = useLocate(asked ? { kind: "thing", workspace: from, thing } : undefined);
	if (home !== undefined && usable) return { kind: "ready", workspace: home, name: homeRow.name };
	if (!asked || atFrom.kind === "loading") return { kind: "loading" };
	if (atFrom.kind === "failed") return atFrom;
	const row = locatedThing(atFrom);
	return row?.letIn === true && !row.hidden
		? { kind: "ready", workspace: from, name: row.name }
		: { kind: "unavailable" };
}

type Named = {
	readonly pane: PaneId;
	readonly onName: (pane: PaneId, name: string | undefined) => void;
};

/** Reports the name of `pin`'s tab as it changes; draws nothing. */
export function PinName({ pin, ...named }: Named & { readonly pin: Pin }) {
	switch (pin.kind) {
		case "session":
			return <SessionName {...named} session={pin.session} />;
		case "thing":
			return <ThingName {...named} pin={pin} />;
		case "part":
			return <PartName {...named} pin={pin} />;
	}
}

function useReport({ pane, onName }: Named, name: string | undefined): void {
	useEffect(() => onName(pane, name), [pane, name, onName]);
}

function useSessionName(session: SessionId): string | undefined {
	const { t } = useMessages(messages);
	const held = useWorkspace(session as unknown as WorkspaceId, INFO);
	if (held.kind === "loading") return undefined;
	return held.kind === "ready" ? held.held.data.info.name || t("chat") : t("notAvailable");
}

function SessionName({ session, ...named }: Named & { readonly session: SessionId }) {
	useReport(named, useSessionName(session));
	return null;
}

function ThingName({ pin, ...named }: Named & { readonly pin: PinOf<"thing"> }) {
	const { t } = useMessages(messages);
	const at = useThingAt(pin.thing, pin.from);
	useReport(named, at.kind === "ready" ? at.name : at.kind === "loading" ? undefined : t("notAvailable"));
	return null;
}

/** A side view's own name with its session's: several sessions have terminals. */
function PartName({ pin, pane, onName }: Named & { readonly pin: PinOf<"part"> }) {
	const { t } = useMessages(messages);
	const text = useMessageText();
	const session = useSessionName(pin.session);
	const entry = sideEntry(useRegistry(SessionParts), pin.part);
	const told = useCallback(
		(name: string | undefined) => {
			const view = name ?? entry?.tabTitle(pin.piece) ?? (entry === undefined ? undefined : text(entry.title));
			onName(pane, view === undefined || session === undefined ? view : t("inSession", view, session));
		},
		[entry, pin.piece, text, session, onName, pane, t],
	);
	const Reporter = entry?.tabName;
	useEffect(() => told(undefined), [told]);
	return Reporter === undefined ? null : <Reporter onName={told} piece={pin.piece} session={pin.session} />;
}
