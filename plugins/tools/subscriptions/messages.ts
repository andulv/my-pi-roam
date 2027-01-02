// English strings for `catherder.subscriptions`.

import { subscriptionsPlugin } from "./plugin.ts";
import { sendLabels } from "./send-to-agent-messages.ts";

export const messages = subscriptionsPlugin.messages({
	en: {
		...sendLabels,
		title: "Subscriptions",
		sendProvider: (provider: string) => `Active provider: ${provider}.`,
		sendQuotaUsed: (number: number, length: string, used: string) =>
			`Quota window ${number}${length ? ` (${length})` : ""}: ${used} used.`,
		ownerOnly: "Subscriptions are available only to Pi owners.",
		commandOpen: "Open subscriptions",
		close: "Close",
		refreshLabel: "Refresh subscriptions",
		openInSidebar: "Open in sidebar",
		checking: "Checking…",
		checkingAccounts: "Checking connected accounts…",
		unavailable: "Unavailable",
		stale: "Stale",
		staleReading: "Stale reading: the last check failed, these are the figures before it.",
		couldNotCheck: "Could not check subscriptions.",
		noAccounts: "No supported subscription or credit accounts connected.",
		checked: (count: number, at: string) => `${count} ${count === 1 ? "account" : "accounts"} · checked ${at}`,
		nowLine: (now: string) => `Now ${now}`,
		modelCount: (count: number) => `${count} ${count === 1 ? "model" : "models"}`,
		activeSuffix: " (in use)",
		legendUsed: "quota used",
		legendElapsed: "time elapsed",
		legendCaution: "near pace",
		legendHigh: "well ahead of pace",
		unusedLimits: (count: number) => `Unused limits (${count})`,
		otherAllowances: "Other reported allowances",
		noMetered: "No metered usage reported.",
	},
});
