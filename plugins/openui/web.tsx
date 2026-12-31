import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { DescriptionIcon, requestForm } from "@earendil-works/pi-roam/v1/web";
import { switchesPage } from "@earendil-works/pi-roam/v1/web/harness";
import {
	type ComposerButtonProps,
	composerPart,
	type ItemCall,
	toolCard,
} from "@earendil-works/pi-roam/v1/web/transcript";
import { useLayoutEffect } from "react";
import { Card, QuestionCard } from "./card.tsx";
import { ASK, Kind, names, Questions, SHOW } from "./contract.ts";
import { openui } from "./plugin.ts";

const messages = openui.messages({
	en: {
		title: "OpenUI",
		note: "Let agents ask for decisions and show interactive cards in chat. Submitted answers are visible in the conversation.",
		hidden: "OpenUI tools are unavailable here.",
		ask: "Ask questions and wait for answers",
		show: "Show interactive cards",
		asked: "Asked for input",
		askedSummary: (place: "first" | "later") => (place === "first" ? "Asked for input" : "asked for input"),
		asking: "Waiting for input",
		shown: "Showed a card",
	},
});
export default defineFacet((_host, self) => {
	self.contribute(Translations, messages.translations);
	switchesPage(self, Kind, {
		title: messages.message("title"),
		icon: DescriptionIcon,
		switches: names,
		note: messages.message("note"),
		hiddenLine: messages.message("hidden"),
		labels: { [ASK]: { label: messages.message("ask") }, [SHOW]: { label: messages.message("show") } },
	});
	requestForm(self, Questions, QuestionCard, { icon: DescriptionIcon, keepDraft: true });
	toolCard(self, ASK, {
		describe: () => ({ kind: "tool", verb: messages.message("asked") }),
		running: () => ({ kind: "tool", verb: messages.message("asking") }),
		summary: (count, place) => ({ count, message: messages.message("askedSummary", place) }),
	});
	toolCard(self, SHOW, {
		standalone: true,
		describe: () => ({ kind: "tool", verb: messages.message("shown") }),
		item: Show,
	});
	composerPart(self, { slot: "footer", part: openui.id("draft"), component: Composer });
});
// Use only the matching, live composer. Never guess between panes, replace the
// current draft or send a message on a person's behalf.
const composers = new Set<ComposerButtonProps>();
function Composer(props: ComposerButtonProps) {
	useLayoutEffect(() => {
		composers.add(props);
		return () => {
			composers.delete(props);
		};
	}, [props]);
	return null;
}
function Show({ call }: { call: ItemCall }) {
	const ui = call.args.kind === "object" ? call.args.value.ui : undefined;
	const conversation =
		call.details && typeof call.details === "object" && "conversation" in call.details
			? call.details.conversation
			: null;
	if (typeof ui !== "string") return null;
	return (
		<Card
			ui={ui}
			stage={(text) => {
				const matches = [...composers].filter(
					(c) => c.where.session === call.session && c.where.conversation === conversation,
				);
				if (matches.length !== 1) return false;
				matches[0].insert(text);
				matches[0].focus();
				return true;
			}}
		/>
	);
}
