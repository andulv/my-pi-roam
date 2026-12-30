import { arr, str, type ThingId } from "@earendil-works/pi-roam/v1";
import { plugin, usePageSlot } from "@earendil-works/pi-roam/v1/web";
import { useEffect } from "react";

const envelope = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20">
<rect y="2.5" width="20" height="15" rx="3" fill="#2885e5"/>
<path d="M1 16.5 8 10h4l7 6.5c-.6.6-1.2 1-2 1H3c-.8 0-1.4-.4-2-1" fill="#469efa"/>
<path d="M1.7 5.2 9 10.7q1 .8 2 0l7.3-5.5" fill="none" stroke="white" stroke-width="1.8" stroke-linecap="round"/>
</svg>`;
const image = `data:image/svg+xml,${encodeURIComponent(envelope)}`;
export const MailIcon = () => (
	<svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true">
		<image href={image} x="2" y="2" width="20" height="20" />
	</svg>
);

// Pi's thing panes don't carry the sidebar icon into the tab. Like Drive, remember
// only IDs on this device so background tabs can show the icon before mounting.
const mailboxes = plugin("catherder.imap-mailboxes").pageSlot<readonly string[]>("tab-mailboxes", {
	initial: [],
	stored: { version: 1, schema: arr(str()) },
});
export function useMailTab(thing: ThingId) {
	const [, remember] = usePageSlot(mailboxes);
	useEffect(() => {
		remember((ids) => (ids.includes(thing) ? ids : [...ids.slice(-49), thing]));
	}, [thing, remember]);
}
export function MailTabIcons() {
	const [ids] = usePageSlot(mailboxes);
	useEffect(() => {
		const tabs = ids
			.filter((id) => /^[\w-]+$/.test(id))
			.map((id) => `[data-pane-tab="thing:${id}"] [role="tab"]:not(:has(> [aria-hidden="true"]))::before`);
		if (!tabs.length || !document.adoptedStyleSheets) return;
		const sheet = new CSSStyleSheet();
		sheet.replaceSync(
			`${tabs.join(",")}{content:"";flex:none;inline-size:16px;block-size:16px;background:center/contain no-repeat url("${image}")}`,
		);
		document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
		return () => {
			document.adoptedStyleSheets = document.adoptedStyleSheets.filter((s) => s !== sheet);
		};
	}, [ids]);
	return null;
}
