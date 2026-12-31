// The sidebar's links and a session's Chat tab have no extension point for a click. This glue reads the marks they
// carry; without them it leaves ordinary navigation alone. It changes no link.
import type { ThingId } from "@earendil-works/pi-roam/v1";

/** The Chat tab of the session area `area` in the desktop Coding app. */
export function chatTab(area: Element | null): HTMLElement | null {
	if (!area?.closest('[data-coding-app="desktop"]')) return null;
	return area.querySelector<HTMLElement>('[data-pane-tabs] [data-pane-tab="transcript"]');
}

/** The sidebar row a plain click would open; `undefined` for any other click (a new tab, a download, a menu). */
function rowOf(event: MouseEvent): HTMLAnchorElement | undefined {
	if (!event.cancelable || event.defaultPrevented || event.button !== 0) return undefined;
	if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return undefined;
	if (!(event.target instanceof Element)) return undefined;
	const link = event.target.closest<HTMLAnchorElement>(
		"[data-coding-rail] a[data-coding-thing], [data-coding-rail] a[data-coding-row]",
	);
	if (link === null || link.hasAttribute("download") || (link.target !== "" && link.target !== "_self"))
		return undefined;
	return link;
}

/** While the chat of `tab` shows, a plain click on one of `items` in the sidebar opens it by `open`. */
export function previewClicks(tab: HTMLElement, items: ReadonlySet<ThingId>, open: (id: ThingId) => void) {
	const app = tab.closest<HTMLElement>('[data-coding-app="desktop"]');
	if (!app) return;
	const click = (event: MouseEvent) => {
		if (!tab.isConnected || !tab.hasAttribute("data-active") || !app.contains(tab)) return;
		const id = rowOf(event)?.dataset.codingThing as ThingId | undefined;
		if (id === undefined || !items.has(id)) return;
		open(id);
		event.preventDefault();
	};
	app.addEventListener("click", click);
	return () => app.removeEventListener("click", click);
}

/**
 * A plain click in the sidebar of `app` on what a pinned pane shows already goes there (`go`, answering whether it
 * did) instead of opening it a second time. Captured, so it comes before `previewClicks`.
 */
export function pinnedClicks(app: Element, go: (row: { thing?: string; workspace?: string }) => boolean) {
	const click = (event: Event) => {
		const link = rowOf(event as MouseEvent);
		if (link === undefined) return;
		const { codingThing: thing, codingRow: workspace } = link.dataset;
		if (go({ thing, workspace })) event.preventDefault();
	};
	app.addEventListener("click", click, { capture: true });
	return () => app.removeEventListener("click", click, { capture: true });
}
