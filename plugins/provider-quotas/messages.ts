// The plugin's texts people read: the rail group's title, the command, a card's words and the lines a window, a credit
// and a reset are shown in. Dates and numbers go through `/v1`'s `formatTime` and `formatNumber`, so Chord keeps one
// formatter per options object and per reader's language. Prompts, logs and codes stay English and live elsewhere.

import { formatNumber, formatTime } from "@earendil-works/pi-roam/v1";
import { quotasPlugin } from "./plugin.ts";

/** A reset time in a row beside its bar: the weekday and the time within the coming week. */
const RESET_SHORT: Intl.DateTimeFormatOptions = { weekday: "short", hour: "2-digit", minute: "2-digit" };
/** A reset time beyond the coming week: the day and the month. */
const RESET_DAY: Intl.DateTimeFormatOptions = { day: "numeric", month: "short" };
/** A reset time in full, for a hover text: the weekday, the day, the month and the time. */
const RESET_FULL: Intl.DateTimeFormatOptions = {
	weekday: "short",
	day: "numeric",
	month: "short",
	year: "numeric",
	hour: "2-digit",
	minute: "2-digit",
};
/** A reading's time: the time with its zone, stated once for every reset beside it. */
const READ_AT: Intl.DateTimeFormatOptions = { hour: "2-digit", minute: "2-digit", timeZoneName: "short" };
/** A reading's date, with the time. */
const READ_AT_FULL: Intl.DateTimeFormatOptions = { dateStyle: "medium", timeStyle: "short" };
/** Hours of a period elapsed: at most one decimal. */
const ELAPSED: Intl.NumberFormatOptions = { maximumFractionDigits: 1 };
/** A percentage: at most one decimal. */
const PERCENT: Intl.NumberFormatOptions = { maximumFractionDigits: 1 };
/** A count the provider reports (web searches, premium interactions): whole numbers. */
const WHOLE: Intl.NumberFormatOptions = { maximumFractionDigits: 0 };

/** The plugin's texts, by key. */
export const messages = quotasPlugin.messages({
	en: {
		sectionTitle: "Provider Quotas",
		command: "Provider Quotas",
		commandHint: "How much of each provider's allowance is left, and when it resets",
		sheetTitle: "Provider Quotas",
		refresh: "Refresh",
		settings: "Settings",
		close: "Close",
		stale: "Stale reading",
		noData: "No quota data available.",
		noSource: "No quota source for this provider.",
		notAvailable: "Not available.",
		/** Why a reading can't be made, by `QuotaUnavailable`'s `why`. */
		unavailableApiKey: "An API key has no subscription limits to show.",
		unavailableNotReadable: "Pi's sign-in doesn't reach this provider's quota.",
		unavailableConfigured: "A provider set up from models.json can't be read for its quota.",
		asOf: (at: number) => `As of ${formatTime(at, READ_AT_FULL)}`,
		readAt: (at: number) => `Updated ${formatTime(at, READ_AT)}`,
		usedPercent: (percent: number) => `${formatNumber(percent, PERCENT)}% used`,
		/** A time-bounded window's share: "0.9 of 5 hours - 1% used". */
		elapsedHours: (elapsed: number, total: number, used: string) =>
			`${formatNumber(elapsed, ELAPSED)} of ${formatNumber(total, ELAPSED)} hours - ${used}`,
		elapsedDays: (elapsed: number, total: number, used: string) =>
			`${formatNumber(elapsed, ELAPSED)} of ${formatNumber(total, ELAPSED)} days - ${used}`,
		/** A counted window: "0 / 1,000". */
		countUsed: (used: number, limit: number) => `${formatNumber(used, WHOLE)} / ${formatNumber(limit, WHOLE)}`,
		countUsedOf: (used: number, limit: number) =>
			`${formatNumber(used, WHOLE)} used of ${formatNumber(limit, WHOLE)}`,
		limited: "Limit reached",
		notStarted: "Not started",
		resetsAt: (at: number) => `Resets ${formatTime(at, RESET_FULL)}`,
		resetShort: (at: number) => formatTime(at, RESET_SHORT),
		resetDay: (at: number) => formatTime(at, RESET_DAY),
		/** The bar's words for assistive tech. */
		barLabel: (label: string, used: string) => `${label}; ${used}`,
		barElapsed: (label: string, percent: number, used: string) =>
			`${label}; ${formatNumber(percent, PERCENT)} of the period elapsed; ${used}`,
		barPace: (pace: string) => `; ${pace}`,
		paceOnTrack: "comfortably within the period pace",
		paceCaution: "near or slightly ahead of the period pace",
		paceHigh: "well ahead of the period pace",
		legendUsage: "Usage",
		legendElapsed: "Elapsed",
		allowance: (percent: number) => `Up to ${formatNumber(percent, PERCENT)}% of your weekly limit`,
		creditsLeft: (remaining: string, total: string) => `${remaining} left of ${total}`,
		creditsTitle: "Credit",
		keyLimitTitle: "Key limit",
		spent: "Spent",
		spentToday: (amount: string) => `Today ${amount}`,
		spentThisWeek: (amount: string) => `Week ${amount}`,
		spentThisMonth: (amount: string) => `Month ${amount}`,
		spendTitle: "Usage credits",
		spendOff: "off",
		spendUsed: (amount: string) => `${amount} used`,
		resetsAvailable: (count: number) =>
			count === 1 ? "1 limit reset available" : `${formatNumber(count, WHOLE)} limit resets available`,
		resetExpires: (at: number) => `expires ${formatTime(at, RESET_FULL)}`,
		planDetail: (id: string, detail: string | undefined) => (detail === undefined ? id : `${id} · ${detail}`),
		/** The footer line under a session's composer: "Codex 5h 1% · 7d 1%". */
		footerWindow: (short: string, percent: number) => `${short} ${formatNumber(percent, PERCENT)}%`,
		periodFiveHours: "5h",
		periodWeek: "7d",
		periodMonth: "30d",
		/** Z.AI's peak-priced hours, in the reader's local time. */
		glmPeakNote: (window: string) => `Peak pricing ×3: Mon–Fri, ${window}.`,
		glmPeakNow: "now in peak hours",
		quotaOf: (provider: string) => `${provider} quota`,
		nothingHere: "No model providers here yet.",
	},
	de: {
		sectionTitle: "Kontingente",
		command: "Kontingente",
		commandHint: "Wie viel vom Kontingent jedes Anbieters übrig ist und wann es zurückgesetzt wird",
		sheetTitle: "Kontingente",
		refresh: "Aktualisieren",
		settings: "Einstellungen",
		close: "Schließen",
		stale: "Veraltete Messung",
		noData: "Keine Kontingentdaten verfügbar.",
		noSource: "Keine Kontingentquelle für diesen Anbieter.",
		notAvailable: "Nicht verfügbar.",
		unavailableApiKey: "Ein API-Schlüssel hat keine Abo-Limits zum Anzeigen.",
		unavailableNotReadable: "Pis Anmeldung reicht nicht bis zum Kontingent dieses Anbieters.",
		unavailableConfigured: "Ein aus models.json eingerichteter Anbieter lässt sich nicht auf sein Kontingent lesen.",
		asOf: (at: number) => `Stand ${formatTime(at, READ_AT_FULL)}`,
		readAt: (at: number) => `Aktualisiert ${formatTime(at, READ_AT)}`,
		usedPercent: (percent: number) => `${formatNumber(percent, PERCENT)} % verbraucht`,
		elapsedHours: (elapsed: number, total: number, used: string) =>
			`${formatNumber(elapsed, ELAPSED)} von ${formatNumber(total, ELAPSED)} Stunden - ${used}`,
		elapsedDays: (elapsed: number, total: number, used: string) =>
			`${formatNumber(elapsed, ELAPSED)} von ${formatNumber(total, ELAPSED)} Tagen - ${used}`,
		countUsed: (used: number, limit: number) => `${formatNumber(used, WHOLE)} / ${formatNumber(limit, WHOLE)}`,
		countUsedOf: (used: number, limit: number) =>
			`${formatNumber(used, WHOLE)} verbraucht von ${formatNumber(limit, WHOLE)}`,
		limited: "Limit erreicht",
		notStarted: "Nicht begonnen",
		resetsAt: (at: number) => `Zurückgesetzt ${formatTime(at, RESET_FULL)}`,
		resetShort: (at: number) => formatTime(at, RESET_SHORT),
		resetDay: (at: number) => formatTime(at, RESET_DAY),
		barLabel: (label: string, used: string) => `${label}; ${used}`,
		barElapsed: (label: string, percent: number, used: string) =>
			`${label}; ${formatNumber(percent, PERCENT)} des Zeitraums verstrichen; ${used}`,
		barPace: (pace: string) => `; ${pace}`,
		paceOnTrack: "klar im Rahmen des Zeitraums",
		paceCaution: "nahe oder leicht vor dem Zeitraum",
		paceHigh: "deutlich vor dem Zeitraum",
		legendUsage: "Verbrauch",
		legendElapsed: "Verstrichen",
		allowance: (percent: number) => `Bis zu ${formatNumber(percent, PERCENT)} % Ihres Wochenlimits`,
		creditsLeft: (remaining: string, total: string) => `${remaining} übrig von ${total}`,
		creditsTitle: "Guthaben",
		keyLimitTitle: "Schlüssellimit",
		spent: "Ausgegeben",
		spentToday: (amount: string) => `Heute ${amount}`,
		spentThisWeek: (amount: string) => `Woche ${amount}`,
		spentThisMonth: (amount: string) => `Monat ${amount}`,
		spendTitle: "Nutzungsguthaben",
		spendOff: "aus",
		spendUsed: (amount: string) => `${amount} verbraucht`,
		resetsAvailable: (count: number) =>
			count === 1 ? "1 Limit-Rücksetzung verfügbar" : `${formatNumber(count, WHOLE)} Limit-Rücksetzungen verfügbar`,
		resetExpires: (at: number) => `läuft ab ${formatTime(at, RESET_FULL)}`,
		planDetail: (id: string, detail: string | undefined) => (detail === undefined ? id : `${id} · ${detail}`),
		footerWindow: (short: string, percent: number) => `${short} ${formatNumber(percent, PERCENT)} %`,
		periodFiveHours: "5h",
		periodWeek: "7t",
		periodMonth: "30t",
		glmPeakNote: (window: string) => `Spitzenpreis ×3: Mo–Fr, ${window}.`,
		glmPeakNow: "jetzt in Spitzenzeiten",
		quotaOf: (provider: string) => `${provider}-Kontingent`,
		nothingHere: "Hier gibt es noch keine Modellanbieter.",
	},
});
