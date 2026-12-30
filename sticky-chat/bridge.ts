import type { ThingId } from "@earendil-works/pi-roam/v1";

// Limit the DOM glue to the desktop Coding app's own transcript and sidebar. No
// changes to links, no replacement of the standard rail, tabs or layout engine.
export function chatTab(marker: HTMLElement | null): HTMLElement | null {
	const body = marker?.closest('[data-pane-body][data-pane="transcript"]');
	const area = body?.closest("[data-coding-area]");
	if (!area?.closest('[data-coding-app="desktop"]')) return null;
	return area.querySelector<HTMLElement>('[data-pane-tabs] [data-pane-tab="transcript"]');
}

export function listen(tab: HTMLElement, items: ReadonlySet<ThingId>, open: (id: ThingId) => void) {
	const app = tab.closest<HTMLElement>('[data-coding-app="desktop"]');
	if (!app) return;
	// Normal link following happens at document bubble. Let row/menu handlers go
	// first, and prevent only the default navigation of eligible content links.
	const click = (event: MouseEvent) => {
		if (
			!event.cancelable ||
			event.defaultPrevented ||
			event.button !== 0 ||
			event.altKey ||
			event.ctrlKey ||
			event.metaKey ||
			event.shiftKey
		)
			return;
		if (!tab.isConnected || !tab.hasAttribute("data-active") || !app.contains(tab)) return;
		const a =
			event.target instanceof Element
				? event.target.closest<HTMLAnchorElement>("[data-coding-rail] a[data-coding-thing]")
				: null;
		if (!a || a.hasAttribute("download") || (a.target && a.target !== "_self")) return;
		const id = a.dataset.codingThing as ThingId | undefined;
		if (!id || !items.has(id)) return;
		open(id);
		event.preventDefault();
	};
	app.addEventListener("click", click);
	return () => app.removeEventListener("click", click);
}
