import { bool, defineFacet, type SessionId, type ThingId } from "@earendil-works/pi-roam/v1";
import {
	createPortal,
	plugin,
	useNarrowViewport,
	usePageSlot,
	useRegistry,
	useThings,
} from "@earendil-works/pi-roam/v1/web";
import { useSessionTabs } from "@earendil-works/pi-roam/v1/web/coding";
import { ThingPages } from "@earendil-works/pi-roam/v1/web/kit";
import {
	type ComposerButtonProps,
	composerPart,
	type SessionSide,
	useSessionSide,
} from "@earendil-works/pi-roam/v1/web/transcript";
import { useEffect, useRef, useState } from "react";
import { chatTab, listen } from "./bridge.ts";
import { pinnedTabsPlugin } from "./plugin.ts";
import styles from "./sticky.module.css";

const sticky = plugin("catherder.pinned-tabs");
const Enabled = sticky.pageSlot("enabled", { initial: false, stored: { version: 1, schema: bool() } });
export default defineFacet((_host, self) => {
	composerPart(self, { slot: "controls", part: pinnedTabsPlugin.id("pin"), component: PinMount });
});
function PinMount({ where }: ComposerButtonProps) {
	const side = useSessionSide();
	const narrow = useNarrowViewport();
	if (!side || !where.session || narrow) return null;
	return <ChatPin key={where.session} session={where.session} side={side} />;
}
function ChatPin({ side, session }: { side: SessionSide; session: SessionId }) {
	const [enabled, setEnabled] = usePageSlot(Enabled, session);
	const marker = useRef<HTMLSpanElement>(null);
	const [tab, setTab] = useState<HTMLElement | null>(null);
	const tabs = useSessionTabs();
	// The pane's body is reparented when groups split. Resolve the tab again
	// after layout, without observing the transcript or polling the document.
	useEffect(() => {
		const area = tabs?.area.current;
		const target = chatTab(marker.current);
		setTab(!area || area.contains(target) ? target : null);
	}, [tabs]);
	return (
		<>
			<span ref={marker} hidden />
			{tab &&
				createPortal(
					<button
						className={styles.pin}
						type="button"
						aria-pressed={enabled}
						aria-label="Keep chat visible"
						title={
							enabled
								? "Unpin Chat · restore normal sidebar navigation"
								: "Pin Chat · open sidebar content beside this conversation"
						}
						onClick={() => setEnabled(!enabled)}
					>
						<svg
							aria-hidden="true"
							width="15"
							height="15"
							viewBox="0 0 24 24"
							fill={enabled ? "currentColor" : "none"}
							stroke="currentColor"
							strokeWidth="1.8"
							strokeLinecap="round"
							strokeLinejoin="round"
						>
							<path d="M7 3h10l-2 3v5l4 4v1H5v-1l4-4V6zM12 16v6" />
						</svg>
					</button>,
					tab,
				)}
			{enabled && tab && <Navigation tab={tab} side={side} session={session} />}
		</>
	);
}
function Navigation({ tab, side, session }: { tab: HTMLElement; side: SessionSide; session: SessionId }) {
	const things = useThings(session);
	const pages = useRegistry(ThingPages);
	useEffect(() => {
		if (things.kind !== "ready" || !pages) return;
		const items = new Set<ThingId>();
		for (const row of things.rows) {
			if (row.letIn && !row.hidden && row.available && (pages.get(row.kind)?.value.views.length ?? 0) > 0)
				items.add(row.thing);
		}
		return listen(tab, items, (id) => side.open(id, { pending: true }));
	}, [tab, side, things, pages]);
	return null;
}
