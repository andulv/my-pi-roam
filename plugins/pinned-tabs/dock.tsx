// The pinned panes: a column beside the Coding app's main area, a pane layout of its own, that stays while the main
// area goes from page to page. What is pinned and shows in the main area itself (the chat just pinned) isn't drawn a
// second time: its pane comes once the main area leaves it.
//
// The Coding app has no place for a column. This is a part of its sidebar, which stays mounted for the app's whole
// life, drawn through a portal into an element put beside the main area. Without the app's mark there is none.
import { IconButton } from "@earendil-works/elanor-react";
import type { ThingId } from "@earendil-works/pi-roam/v1";
import {
	ChatBubbleIcon,
	CommandScope,
	createPortal,
	DockToRightIcon,
	useMessages,
	useNarrowViewport,
	useRegistry,
} from "@earendil-works/pi-roam/v1/web";
import {
	activatePane,
	applyPaneEdit,
	groupsOf,
	type Pane,
	type PaneEdit,
	type PaneGroupId,
	type PaneId,
	PaneLayout,
	type PaneNode,
} from "@earendil-works/pi-roam/v1/web/layout";
import { SessionParts } from "@earendil-works/pi-roam/v1/web/transcript";
import { type ReactNode, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Boundary, PaneBoundary } from "./boundary.tsx";
import { pinnedClicks } from "./bridge.ts";
import { Edge } from "./edge.tsx";
import { useFocusOfThePerson } from "./focus.ts";
import { sideEntry, useMainShows } from "./main-shows.ts";
import { messages } from "./messages.ts";
import { TabPins } from "./pin-button.tsx";
import { PinContent, PinName } from "./pin-content.tsx";
import { PagePin, PinCommands, usePieceOfMain, useRowPins } from "./pinning.tsx";
import styles from "./pins.module.css";
import { atPiece, entriesOf, type Pin, type Pinned, type Side, sessionPane, thingPane } from "./pins.ts";
import { type PinActs, usePinned } from "./slots.ts";

export function DockShell() {
	const narrow = useNarrowViewport();
	return narrow ? null : (
		<Boundary failed={() => null} what="the pinned panes">
			<Shell />
		</Boundary>
	);
}

function Shell() {
	const [pinned, acts] = usePinned();
	const main = useMainShows();
	const shown = useMemo(() => entriesOf(pinned).filter(([pane]) => pane !== main?.pane), [pinned, main?.pane]);
	const [app, setApp] = useState<HTMLElement | null>(null);
	useLayoutEffect(() => setApp(document.querySelector<HTMLElement>('[data-coding-app="desktop"]')), []);
	usePieceOfMain(main, pinned, acts);
	useRowPins(pinned, acts);
	return (
		<>
			<PinCommands />
			{main?.kind === "thing" ? <PagePin acts={acts} main={main} pinned={pinned} /> : null}
			{app === null || pinned.tree === null || shown.length === 0 ? null : (
				<Beside app={app} side={pinned.side}>
					<Dock acts={acts} app={app} pinned={pinned} shown={shown} tree={pinned.tree} />
				</Beside>
			)}
		</>
	);
}

/** `children` in the app's row, at `side` of the main area. */
function Beside({
	app,
	side,
	children,
}: {
	readonly app: HTMLElement;
	readonly side: Side;
	readonly children: ReactNode;
}) {
	const [host] = useState(() => {
		const element = document.createElement("div");
		element.className = styles.host!;
		return element;
	});
	useLayoutEffect(() => {
		const main = app.querySelector(":scope > main");
		if (side === "start") main?.before(host);
		else main?.after(host);
	}, [app, host, side]);
	useLayoutEffect(() => () => host.remove(), [host]);
	return createPortal(children, host);
}

function Dock({
	app,
	pinned,
	tree,
	shown,
	acts,
}: {
	readonly app: HTMLElement;
	readonly pinned: Pinned;
	readonly tree: PaneNode;
	readonly shown: readonly (readonly [PaneId, Pin])[];
	readonly acts: PinActs;
}) {
	const { t } = useMessages(messages);
	const parts = useRegistry(SessionParts);
	const { side } = pinned;
	const root = useRef<HTMLElement>(null);
	const [focused, setFocused] = useState<PaneId>();
	// Back in the main area, no pinned pane is the one in use.
	useEffect(() => {
		const main = app.querySelector(":scope > main");
		const left = () => setFocused(undefined);
		main?.addEventListener("focusin", left);
		main?.addEventListener("pointerdown", left);
		return () => {
			main?.removeEventListener("focusin", left);
			main?.removeEventListener("pointerdown", left);
		};
	}, [app]);
	const [names, setNames] = useState<ReadonlyMap<PaneId, string | undefined>>(new Map());
	const onName = useCallback(
		(pane: PaneId, name: string | undefined) =>
			setNames((known) => (known.get(pane) === name ? known : new Map(known).set(pane, name))),
		[],
	);
	const guard = useFocusOfThePerson();
	const onPiece = useCallback(
		(pane: PaneId, piece: readonly string[]) => acts.change((now) => atPiece(now, pane, piece)),
		[acts],
	);
	const panes = useMemo(
		() =>
			shown.map(([pane, pin]): Pane => {
				const entry = pin.kind === "part" ? sideEntry(parts, pin.part) : undefined;
				return {
					pane,
					title: names.get(pane) ?? t("loading"),
					icon: pin.kind === "session" ? ChatBubbleIcon : entry?.icon,
					closable: true,
					// A terminal's scrollback, a page in the browser, what is being written in a Google document.
					keepMounted: pin.kind !== "session",
					content: (
						<PaneBoundary>
							<Arrival arrived={guard.arrived} pane={pane} />
							<PinContent onPiece={onPiece} pane={pane} pin={pin} />
						</PaneBoundary>
					),
				};
			}),
		[shown, parts, names, t, guard.arrived, onPiece],
	);
	useClicksToPinned(app, root, shown, acts, (pane) => {
		guard.allow(pane);
		setFocused(pane);
	});
	// The first group that shows: one button for the whole column.
	const first = groupsOf(tree).find((group) => group.tabs.some((tab) => shown.some(([pane]) => pane === tab)));
	const groupEnd = (group: PaneGroupId) =>
		group !== first?.paneGroup ? null : (
			<IconButton
				aria-label={t("swap")}
				data-pinned-swap=""
				hierarchy="tertiary"
				onClick={() => acts.change((now) => ({ ...now, side: side === "start" ? "end" : "start" }))}
				title={t("swap")}
			>
				<span className={styles.swap} data-side={side}>
					<DockToRightIcon />
				</span>
			</IconButton>
		);
	const [dragged, setDragged] = useState<number>();
	const share = dragged ?? pinned.share;
	const edge = (
		<Edge
			app={app}
			dock={root}
			onDrag={setDragged}
			onShare={(next) => acts.change((now) => ({ ...now, share: next }))}
			share={share}
			side={side}
		/>
	);
	return (
		<>
			{side === "end" ? edge : null}
			<aside
				{...guard.events}
				aria-label={t("pinned")}
				className={styles.dock}
				data-pinned-panes={side}
				ref={root}
				style={{ flexGrow: share / (1 - share) }}
			>
				{/* A scope of its own: a key pressed with nothing focused stays the main area's. */}
				<CommandScope>
					<PaneLayout
						extendIntoTitleBar
						focused={focused}
						groupEnd={groupEnd}
						onChange={(edit: PaneEdit) =>
							acts.change((now) => (now.tree === null ? now : { ...now, tree: applyPaneEdit(now.tree, edit) }))
						}
						onClose={acts.unpin}
						onFocus={(pane) => {
							setFocused(pane);
							acts.change((now) => (now.tree === null ? now : { ...now, tree: activatePane(now.tree, pane) }));
						}}
						panes={panes}
						tree={tree}
					/>
				</CommandScope>
			</aside>
			{side === "start" ? edge : null}
			{shown.map(([pane, pin]) => (
				<Boundary failed={() => null} key={pane} what="a pinned pane's name">
					<PinName onName={onName} pane={pane} pin={pin} />
				</Boundary>
			))}
			<TabPins
				tabs={shown.map(([pane]) => ({ pane, pinned: true, toggle: () => acts.unpin([pane]) }))}
				within={() => root.current}
			/>
		</>
	);
}

/** Tells `arrived` that the content of `pane` was drawn anew. */
function Arrival({ pane, arrived }: { readonly pane: PaneId; readonly arrived: (pane: PaneId) => void }) {
	useLayoutEffect(() => arrived(pane), [pane, arrived]);
	return null;
}

/** A click in the sidebar on something a pinned pane shows goes to that pane: the main area keeps what it shows. */
function useClicksToPinned(
	app: HTMLElement,
	root: { readonly current: HTMLElement | null },
	shown: readonly (readonly [PaneId, Pin])[],
	acts: PinActs,
	goTo: (pane: PaneId) => void,
): void {
	const latest = useRef({ shown, goTo });
	useLayoutEffect(() => {
		latest.current = { shown, goTo };
	});
	useEffect(
		() =>
			pinnedClicks(app, ({ thing, workspace }) => {
				const id =
					thing !== undefined
						? thingPane(thing as ThingId)
						: sessionPane(workspace as Extract<Pin, { kind: "session" }>["session"]);
				if (!latest.current.shown.some(([pane]) => pane === id)) return false;
				acts.change((now) => (now.tree === null ? now : { ...now, tree: activatePane(now.tree, id) }));
				// Once its tab shows: the message field of a chat, else the pane.
				requestAnimationFrame(() => {
					latest.current.goTo(id);
					const body = root.current?.querySelector<HTMLElement>(`[data-pane-body][data-pane="${CSS.escape(id)}"]`);
					(body?.querySelector<HTMLElement>("[data-composer-field] [data-message]") ?? body)?.focus();
				});
				return true;
			}),
		[app, root, acts],
	);
}
