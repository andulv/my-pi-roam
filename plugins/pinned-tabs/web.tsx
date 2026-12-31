import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { command } from "@earendil-works/pi-roam/v1/web";
import { CodingRailActions, CodingRailSections } from "@earendil-works/pi-roam/v1/web/coding";
import { composerPart } from "@earendil-works/pi-roam/v1/web/transcript";
import { DockShell } from "./dock.tsx";
import { messages } from "./messages.ts";
import { KeepInView, ROW_ACTIONS, StopKeeping } from "./pinning.tsx";
import { pinnedTabsPlugin } from "./plugin.ts";
import { SessionPinsMount } from "./session-pins.tsx";

export default defineFacet((_host, self) => {
	self.contribute(Translations, messages.translations);
	// Draws nothing in the sidebar itself (dock.tsx).
	self.contribute(CodingRailSections, [
		{ slot: "header", part: pinnedTabsPlugin.id("panes"), order: 99, component: DockShell },
	]);
	self.contribute(CodingRailActions, ROW_ACTIONS);
	composerPart(self, { slot: "controls", part: pinnedTabsPlugin.id("pin"), component: SessionPinsMount });
	command(self, KeepInView);
	command(self, StopKeeping);
});
