import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { pageHold, requestForm, thingPage } from "@earendil-works/pi-roam/v1/web";
import { composerPart, SessionParts } from "@earendil-works/pi-roam/v1/web/transcript";
import { AccountSettings, Ask } from "./connect.tsx";
import { AccountKind, Approval, DriveView } from "./contract.ts";
import { Drive, DriveRoute } from "./drive.tsx";
import { filePart } from "./file-pane.tsx";
import { DriveIcon } from "./icons.tsx";
import { messages } from "./messages.ts";
import { googlePlugin } from "./plugin.ts";
import { TabIcons } from "./tab-icon.ts";
import { OpenFile } from "./viewer.tsx";

export default defineFacet((_host, self) => {
	thingPage(self, AccountKind, {
		title: messages.message("account"),
		icon: DriveIcon,
		views: [
			{
				id: DriveView,
				title: messages.message("drive"),
				area: "main",
				component: Drive,
				read: ["info"],
				route: DriveRoute,
				// What a person is writing in Google's editor stays while another tab shows.
				keepMounted: true,
			},
		],
		settings: { component: AccountSettings, read: ["info"] },
	});
	requestForm(self, Approval, ({ answer, canAnswer, decline, input, pending, status }) => (
		// The card around it says the question already.
		<Ask
			question={{ ...input.question, title: "" }}
			account={input.email}
			onAnswer={(choice) => (choice ? answer({ choice }) : decline())}
			disabled={pending || !canAnswer}
			settled={status !== "open"}
		/>
	));
	self.contribute(SessionParts, [filePart]);
	pageHold(self, TabIcons);
	composerPart(self, { slot: "below", part: googlePlugin.id("open-file"), component: OpenFile });
	self.contribute(Translations, messages.translations);
});
