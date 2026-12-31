// The pushpin, on a tab of any pane layout or in the title bar. Pi Roam's tabs have no slot for a control, so it is
// placed in a tab by the mark every tab carries (`data-pane-tab`); without that mark there is no pushpin, nothing else.
import { createPortal, useMessages } from "@earendil-works/pi-roam/v1/web";
import type { PaneId } from "@earendil-works/pi-roam/v1/web/layout";
import { useLayoutEffect, useState } from "react";
import { messages } from "./messages.ts";
import styles from "./pins.module.css";

export function PinButton({
	pinned,
	onToggle,
	bar,
}: {
	readonly pinned: boolean;
	readonly onToggle: () => void;
	/** In the title bar rather than on a tab. */
	readonly bar?: true;
}) {
	const { t } = useMessages(messages);
	return (
		<button
			aria-label={t("keep")}
			aria-pressed={pinned}
			className={bar ? `${styles.pin} ${styles.inBar}` : styles.pin}
			data-pin=""
			onClick={onToggle}
			title={t(pinned ? "unpinHint" : "keepHint")}
			type="button"
		>
			<svg
				aria-hidden="true"
				fill={pinned ? "currentColor" : "none"}
				height="15"
				stroke="currentColor"
				strokeLinecap="round"
				strokeLinejoin="round"
				strokeWidth="1.8"
				viewBox="0 0 24 24"
				width="15"
			>
				<path d="M7 3h10l-2 3v5l4 4v1H5v-1l4-4V6zM12 16v6" />
			</svg>
		</button>
	);
}

export type TabPin = { readonly pane: PaneId; readonly pinned: boolean; readonly toggle: () => void };

const NO_TABS: ReadonlyMap<string, Element> = new Map();

/** A pushpin on each of `tabs` drawn inside the element `within` answers. */
export function TabPins({
	within,
	tabs,
}: {
	readonly within: () => Element | null | undefined;
	readonly tabs: readonly TabPin[];
}) {
	const [found, setFound] = useState(NO_TABS);
	// After each render: a pane dragged to another group gets a new tab.
	useLayoutEffect(() => {
		const next = new Map<string, Element>();
		for (const tab of within()?.querySelectorAll<HTMLElement>("[data-pane-tabs] [data-pane-tab]") ?? [])
			next.set(tab.dataset.paneTab!, tab);
		setFound((known) =>
			known.size === next.size && [...next].every(([pane, tab]) => known.get(pane) === tab) ? known : next,
		);
	});
	return tabs.map(({ pane, pinned, toggle }) => {
		const tab = found.get(pane);
		return tab === undefined ? null : createPortal(<PinButton onToggle={toggle} pinned={pinned} />, tab, pane);
	});
}
