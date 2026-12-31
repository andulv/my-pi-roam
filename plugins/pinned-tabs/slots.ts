import { plugin, slotOf, useHost, usePageSlot } from "@earendil-works/pi-roam/v1/web";
import type { PaneId } from "@earendil-works/pi-roam/v1/web/layout";
import { useMemo } from "react";
import { NOTHING, type Pin, type Pinned, parsePinned, pinPane, unpinPanes } from "./pins.ts";

const web = plugin("catherder.pinned-tabs");

/** The person's pinned panes on this device. */
const PinnedSlot = web.pageSlot<Pinned>("pinned", {
	initial: NOTHING,
	stored: { version: 1, parse: parsePinned },
});

export type PinActs = {
	/** Whether the stored pins are read: an effect writing before that would replace them. */
	readonly ready: () => boolean;
	readonly change: (next: (now: Pinned) => Pinned) => void;
	readonly pin: (pane: PaneId, pin: Pin) => void;
	readonly unpin: (panes: readonly PaneId[]) => void;
};

export function usePinned(): readonly [Pinned, PinActs] {
	const host = useHost();
	const [pinned] = usePageSlot(PinnedSlot);
	const acts = useMemo((): PinActs => {
		const slot = slotOf(host, PinnedSlot);
		const change = (next: (now: Pinned) => Pinned) => {
			const now = slot.read();
			const then = next(now);
			if (then !== now) slot.set(then);
		};
		return {
			ready: slot.ready,
			change,
			pin: (pane, pin) => change((now) => pinPane(now, pane, pin)),
			unpin: (panes) => change((now) => unpinPanes(now, panes)),
		};
	}, [host]);
	return [pinned, acts];
}
