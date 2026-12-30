// The derivations a card makes from a reading: how much of a window has elapsed and whether its use is within the
// period's pace (the green, yellow and red bands), and a provider's peak-priced hours in the reader's local time. Pure:
// no React, no server; one file, so a test calls the functions.

import type { PeakPricing, QuotaPeriod, QuotaWindow } from "./contract.ts";
import { monthDays, periodProgress, shareOf } from "./contract.ts";

/** How a window's use stands against its period's pace. */
export type Pace = "on-track" | "caution" | "high";

/** Cumulative-usage limits that separate the green, yellow and red bands, as shares of the window (0 to 1). */
export type PaceBands = { readonly onTrackLimit: number; readonly cautionLimit: number };

const DAY_MS = 86_400_000;

/**
 * The pace bands for a window `period` of the way through (0 to 1). The first tenth of a window has wider limits: setup
 * work often causes a short burst that says nothing about the rest.
 */
export function paceBands(period: number): PaceBands {
	const elapsed = clamp01(period) * 100;
	return elapsed < 10
		? { onTrackLimit: (15 - elapsed) / 100, cautionLimit: (40 - elapsed * 2) / 100 }
		: { onTrackLimit: (elapsed - 5) / 100, cautionLimit: (elapsed + 10) / 100 };
}

/** How a window `used` (0 to 1) stands `period` of the way through: within the bands, near them, or well past them. */
export function pace(used: number, period: number): Pace {
	const bands = paceBands(period);
	const share = clamp01(used);
	if (share <= bands.onTrackLimit) return "on-track";
	return share <= bands.cautionLimit ? "caution" : "high";
}

/** The message key of a pace's words. */
export function paceKey(of: Pace): "paceOnTrack" | "paceCaution" | "paceHigh" {
	return of === "on-track" ? "paceOnTrack" : of === "caution" ? "paceCaution" : "paceHigh";
}

/** The message key of a period's short name ("5h", "7d", "30d"). */
export function periodKey(period: QuotaPeriod): "periodFiveHours" | "periodWeek" | "periodMonth" {
	return period === "five_hours" ? "periodFiveHours" : period === "week" ? "periodWeek" : "periodMonth";
}

/** Whether a reset time `at` falls within the coming week of `now` (it shows as a weekday and a time, else as a day and a month). */
export function withinWeek(at: number, now: number): boolean {
	return at - now < 6 * DAY_MS;
}

/** The used share of a window, its count's included. */
export function usedShare(window: QuotaWindow): number {
	return shareOf(window);
}

/** How far through its period a window is at `now`, 0 to 1; `undefined` when its period can't be placed. */
export function elapsed(window: QuotaWindow, now: number): number | undefined {
	return periodProgress(window, now);
}

/** How much of a window's period has elapsed, in the unit it is shown in: hours for a five-hour window, days for a week or a month. */
export type Elapsed = { readonly unit: "hours" | "days"; readonly soFar: number; readonly total: number };

/** The period of `window` `period` of the way through (0 to 1), as the words say it: "2.8 of 5 hours", "5.3 of 7 days", "14.3 of 31 days". */
export function elapsedParts(window: QuotaWindow, period: number): Elapsed {
	if (window.period === "five_hours") return { unit: "hours", soFar: 5 * period, total: 5 };
	// A monthly window's length is its own (a month back from its reset); a week is seven days.
	const days = window.period === "month" ? (window.resetsAt === null ? 30 : monthDays(window.resetsAt)) : 7;
	return { unit: "days", soFar: days * period, total: days };
}

/** The pace a window is at, when its period can be placed; `undefined` when it can't (a counted window, no reset time). */
export function paceOf(window: QuotaWindow, now: number): Pace | undefined {
	const period = elapsed(window, now);
	return period === undefined ? undefined : pace(usedShare(window), period);
}

/** One peak-priced span of the reader's local day, as times. */
export type PeakSpan = { readonly from: number; readonly to: number };

/** A provider's peak hours as they fall on the reader's local day around `now`: the spans, and whether `now` is in one. */
export function peakDay(
	peak: PeakPricing,
	now: number,
	localOffsetMinutes: number,
): { readonly spans: readonly PeakSpan[]; readonly inPeak: boolean } {
	const offsetMs = localOffsetMinutes * 60_000;
	const dayStart = now - ((((now + offsetMs) % DAY_MS) + DAY_MS) % DAY_MS);
	const dayEnd = dayStart + DAY_MS;
	// The peak is at a fixed UTC hour, so it is placed on the UTC day, then cut to the reader's.
	const utcDay = Math.floor(dayStart / DAY_MS) * DAY_MS;
	const spans: PeakSpan[] = [];
	// The day before and after too: a peak may cross local midnight.
	for (const shift of [-1, 0, 1]) {
		const start = utcDay + shift * DAY_MS + peak.utcStartHour * 3_600_000;
		if (peak.weekdaysOnly && !isWeekdayAt(start, peak.tzOffsetMinutes)) continue;
		const from = Math.max(start, dayStart);
		const to = Math.min(start + peak.hours * 3_600_000, dayEnd);
		if (to > from) spans.push({ from, to });
	}
	return { spans, inPeak: spans.some(({ from, to }) => now >= from && now < to) };
}

/** Whether the provider's clock at `at` (its offset east of UTC) reads a weekday, Monday to Friday. */
function isWeekdayAt(at: number, tzOffsetMinutes: number): boolean {
	const weekday = new Date(at + tzOffsetMinutes * 60_000).getUTCDay();
	return weekday >= 1 && weekday <= 5;
}

/** `value` kept to 0 to 1. */
function clamp01(value: number): number {
	return Math.min(1, Math.max(0, value));
}

/** How a plan's identifier reads on a chip: the names people know, else the provider's own spelling with its first letter capital. */
const PLAN_WORDS: Readonly<Record<string, string>> = {
	plus: "Plus",
	pro: "Pro",
	pro_plus: "Pro+",
	proplus: "Pro+",
	max: "Max",
	team: "Team",
	enterprise: "Enterprise",
	free: "Free",
	claude_pro: "Pro",
	claude_max: "Max",
	claude_team: "Team",
	claude_enterprise: "Enterprise",
	individual_pro: "Pro",
};

/** A plan's identifier as a chip reads it (see `PLAN_WORDS`). */
export function planWords(id: string): string {
	const known = PLAN_WORDS[id.toLowerCase()];
	if (known !== undefined) return known;
	return id === "" ? "" : `${id[0].toUpperCase()}${id.slice(1)}`;
}
