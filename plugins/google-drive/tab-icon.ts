// The Drive sign on an account's tab. Pi's tabs show an icon only for its own views, not for a thing's, but each names
// the thing it shows (`PaneTabModel.mark`): a style rule for the accounts opened on this device draws it.

import { arr, str, type ThingId } from "@earendil-works/pi-roam/v1";
import { plugin, usePageSlot } from "@earendil-works/pi-roam/v1/web";
import { useEffect } from "react";
import { DRIVE_SIGN } from "./icons.tsx";

const Known = plugin("catherder.google-drive").pageSlot<readonly string[]>("accounts", {
	initial: [],
	stored: { version: 1, schema: arr(str()) },
});

/** Remembers `thing` as an account, so that its tab has the sign also before it is opened again. */
export function useTabIcon(thing: ThingId) {
	const [, setKnown] = usePageSlot(Known);
	useEffect(() => {
		setKnown((known) => (known.includes(thing) ? known : [...known.slice(-49), thing]));
	}, [thing, setKnown]);
}

/** On every page: the rules for the tabs of the accounts known. */
export function TabIcons() {
	const [known] = usePageSlot(Known);
	useEffect(() => {
		const tabs = known
			.filter((thing) => /^[\w-]+$/.test(thing))
			.map((thing) => `[data-pane-tab$="${thing}"] [role="tab"]::before`);
		if (tabs.length === 0) return;
		// Made here and not in a `style` element, which the page's rules for content refuse.
		const rules = new CSSStyleSheet();
		rules.replaceSync(
			`${tabs.join()}{content:"";flex:none;inline-size:16px;block-size:16px;background:center/contain no-repeat url("data:image/svg+xml,${encodeURIComponent(DRIVE_SIGN)}")}`,
		);
		document.adoptedStyleSheets = [...document.adoptedStyleSheets, rules];
		return () => {
			document.adoptedStyleSheets = document.adoptedStyleSheets.filter((one) => one !== rules);
		};
	}, [known]);
	return null;
}
