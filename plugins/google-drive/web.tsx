import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { pageHold, requestForm, thingPage } from "@earendil-works/pi-roam/v1/web";
import { composerPart } from "@earendil-works/pi-roam/v1/web/transcript";
import { AccountSettings, Ask } from "./connect.tsx";
import { AccountKind, Approval, DriveView } from "./contract.ts";
import { Drive, DriveRoute, OpenFile } from "./drive.tsx";
import { DriveIcon } from "./icons.tsx";
import { messages } from "./messages.ts";
import { googlePlugin } from "./plugin.ts";
import { TabIcons } from "./tab-icon.ts";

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
	pageHold(self, TabIcons);
	composerPart(self, { slot: "below", part: googlePlugin.id("open-file"), component: OpenFile });
	self.contribute(Translations, messages.translations);
});
