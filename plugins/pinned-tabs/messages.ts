import { pinnedTabsPlugin } from "./plugin.ts";

export const messages = pinnedTabsPlugin.messages({
	en: {
		keep: "Keep in view",
		keepHint: "Keep in view: stays open beside whatever you open next",
		unpin: "Stop keeping in view",
		unpinHint: "Unpin: stop keeping in view",
		pinned: "Pinned panes",
		resize: "Resize pinned panes",
		swap: "Move pinned panes to the other side",
		loading: "Loading…",
		chat: "Chat",
		notAvailable: "Not available",
		inSession: (view: string, session: string) => `${view} · ${session}`,
		partGone: "The plugin that draws this view isn’t running.",
		failed: "This pane stopped working.",
		retry: "Try again",
	},
});
