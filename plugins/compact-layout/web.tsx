import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { pageHold } from "@earendil-works/pi-roam/v1/web";
import {
	PreferenceChoice,
	type PreferenceControlProps,
	preferenceView,
	usePreference,
} from "@earendil-works/pi-roam/v1/web/preferences";
import { useLayoutEffect } from "react";
import { compact, maxInset, paneInset } from "./plugin.ts";
import "./layout.css";

const messages = compact.messages({
	en: {
		appearance: "Appearance",
		inset: "Pane inset",
		description:
			"Space on each side of desktop panes. Compact: 4 px. Standard: 16 px.",
	},
});

const options = Array.from({ length: maxInset + 1 }, (_, value) => ({
	value,
	label: `${value} px`,
}));

function InsetPicker(props: PreferenceControlProps) {
	const [value, set] = usePreference(paneInset);
	return (
		<PreferenceChoice
			data={{ "data-preference-choice": paneInset.name }}
			{...props}
			value={value}
			options={options}
			onPick={set}
		/>
	);
}

function ApplyInset() {
	const [value] = usePreference(paneInset);
	useLayoutEffect(() => {
		const style = document.documentElement.style;
		style.setProperty("--catherder-pane-inset", `${value}px`);
		return () => {
			style.removeProperty("--catherder-pane-inset");
		};
	}, [value]);
	return null;
}

export default defineFacet((_host, self) => {
	self.contribute(Translations, messages.translations);
	preferenceView(self, {
		preference: paneInset,
		group: messages.message("appearance"),
		title: messages.message("inset"),
		description: messages.message("description"),
		component: InsetPicker,
	});
	pageHold(self, ApplyInset);
});
