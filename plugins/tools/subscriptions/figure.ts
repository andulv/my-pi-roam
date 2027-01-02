// The figures of a reading: how a window, an allowance and a balance are said and drawn. The pane's rows, the
// composer's gauge and its popover all draw from these words, so a figure reads the same wherever it shows. A figure
// is never invented: a window without an elapsed period says so by leaving it out, never by guessing.

import type { KindName } from "@earendil-works/pi-roam/v1";
import type { CSSProperties } from "react";
import type { ReportedAllowance, SubscriptionAccount, SubscriptionProvider, UsageWindow } from "./contract.ts";
import {
	estimatedTimeToHitLimitSeconds,
	type UsagePace,
	type UsageWindowTiming,
	usagePace,
	usageWindowTiming,
} from "./window-math.ts";

/** Each provider's name, how it is paid for and its thing kind, as the account's heading shows them. */
export const PROVIDER_META: Readonly<
	Record<SubscriptionProvider, readonly [name: string, kind: string, fallbackKind: KindName]>
> = {
	"github-copilot": ["GitHub Copilot", "Subscription", "pi.providers.github-copilot" as KindName],
	"openai-codex": ["OpenAI Codex", "Subscription", "pi.providers.openai-codex" as KindName],
	openai: ["OpenAI", "ChatGPT sign-in", "pi.providers.openai" as KindName],
	anthropic: ["Anthropic", "Subscription", "pi.providers.anthropic" as KindName],
	xai: ["xAI", "Subscription", "pi.providers.xai" as KindName],
	radius: ["Radius", "Prepaid credits", "pi.providers.radius" as KindName],
	"opencode-go": ["OpenCode Go", "Subscription", "pi.providers.opencode-go" as KindName],
	openrouter: ["OpenRouter", "API credits", "pi.providers.openrouter" as KindName],
	deepseek: ["DeepSeek", "Prepaid balance", "pi.providers.deepseek" as KindName],
	moonshotai: ["Moonshot AI", "Prepaid balance", "pi.providers.moonshotai" as KindName],
	"moonshotai-cn": ["Moonshot AI CN", "Prepaid balance", "pi.providers.moonshotai-cn" as KindName],
	zai: ["Z.AI", "Coding Plan", "pi.providers.zai" as KindName],
	"zai-coding-cn": ["Z.AI Coding CN", "Coding Plan", "pi.providers.zai-coding-cn" as KindName],
};

const DAY = 86_400;
const HOUR = 3_600;
const WEEK_MS = 6 * 86_400_000;

const numberFmt = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 });
const oneDecimal = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 });
const compactFmt = new Intl.NumberFormat(undefined, { notation: "compact", maximumFractionDigits: 1 });
const clockFmt = new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit" });
const shortResetFmt = new Intl.DateTimeFormat(undefined, { weekday: "short", hour: "2-digit", minute: "2-digit" });
const dayMonthFmt = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short" });
const fullResetFmt = new Intl.DateTimeFormat(undefined, {
	weekday: "short",
	day: "numeric",
	month: "short",
	hour: "2-digit",
	minute: "2-digit",
});
const nowLineFmt = new Intl.DateTimeFormat(undefined, {
	weekday: "short",
	day: "numeric",
	month: "short",
	hour: "2-digit",
	minute: "2-digit",
	timeZoneName: "short",
});

function clampPercent(n: number): number {
	return Math.max(0, Math.min(100, n));
}

/** A percentage without a trailing `.0`: `7%`, `4.2%`. */
export function formatPercent(n: number): string {
	return `${oneDecimal.format(Math.max(0, n))}%`;
}

/** A count in full up to 9,999, compact beyond: `1,000`, `12K`. */
export function formatCount(n: number): string {
	return Math.abs(n) >= 10_000 ? compactFmt.format(n) : numberFmt.format(n);
}

export function formatMoney(currency: string, value: number): string {
	try {
		return new Intl.NumberFormat(undefined, { style: "currency", currency }).format(value);
	} catch {
		return `${currency} ${value.toFixed(2)}`;
	}
}

/** A span in a few words: `22m`, `2h 33m`, `1d 4h`, `14d 3h`; under a minute is `<1m`, nothing at all is `0m`. */
export function formatDuration(seconds: number): string {
	if (!Number.isFinite(seconds) || seconds <= 0) return "0m";
	if (seconds < 60) return "<1m";
	const minutes = Math.floor(seconds / 60);
	const days = Math.floor(minutes / 1440);
	const hours = Math.floor((minutes % 1440) / 60);
	const rest = minutes % 60;
	if (days > 0) return `${days}d${hours ? ` ${hours}h` : ""}`;
	if (hours > 0) return `${hours}h${rest ? ` ${rest}m` : ""}`;
	return `${minutes}m`;
}

/** A window's length as its label says it: `5h`, `7d`, `30d`, `45m`; empty when the provider told none. */
export function windowLength(durationSeconds: number | null): string {
	if (durationSeconds === null || durationSeconds <= 0) return "";
	if (durationSeconds % DAY === 0) return `${durationSeconds / DAY}d`;
	if (durationSeconds % HOUR === 0) return `${durationSeconds / HOUR}h`;
	return formatDuration(durationSeconds);
}

/** How much of a window's period has run, in the window's own unit: `1.2 of 5 hours`, `0.8 of 7 days`. */
export function elapsedOf(durationSeconds: number, elapsedPercent: number): string {
	const elapsed = (durationSeconds * clampPercent(elapsedPercent)) / 100;
	if (durationSeconds % DAY === 0) {
		const days = elapsed / DAY;
		return `${oneDecimal.format(days)} of ${durationSeconds / DAY} ${durationSeconds === DAY && days === 1 ? "day" : "days"}`;
	}
	if (durationSeconds % HOUR === 0) {
		const hours = elapsed / HOUR;
		return `${oneDecimal.format(hours)} of ${durationSeconds / HOUR} ${durationSeconds === HOUR && hours === 1 ? "hour" : "hours"}`;
	}
	return `${formatDuration(elapsed)} of ${formatDuration(durationSeconds)}`;
}

/** The clock of a moment: `13:31`. */
export function formatClock(at: number): string {
	return clockFmt.format(at);
}

/** A reset beside its bar: weekday and time within the coming week, else day and month; `–` when none is reported. */
export function formatShortReset(at: number | null, now: number): string {
	if (at === null) return "–";
	const fmt = at - now < WEEK_MS ? shortResetFmt : dayMonthFmt;
	return fmt.format(at);
}

/** A reset in full, for a tooltip: `Fri 17 Jan, 17:13`. */
export function formatReset(at: number): string {
	return fullResetFmt.format(at);
}

/** When a reading was checked: its clock today, its day and clock before. */
export function formatCheckedAt(at: number, now: number): string {
	const sameDay = new Date(at).toDateString() === new Date(now).toDateString();
	return sameDay ? clockFmt.format(at) : fullResetFmt.format(at);
}

/** The line under the panel: `Now Fri 1 Jan, 13:26 CET`, so every reset reads against the local clock. */
export function formatNowLine(now: number): string {
	return nowLineFmt.format(now);
}

/** `pro` → `Pro`, `claude_pro` → `Claude Pro`, `individual-pro` → `Individual Pro`. */
export function words(id: string): string {
	return id
		.split(/[_-]+/)
		.filter(Boolean)
		.map((word) => (word[0] ?? "").toUpperCase() + word.slice(1))
		.join(" ");
}

/** A window's ring label: its length, or a short word for a window without one. */
export function shortWindowLabel(limitName: string, durationSeconds: number | null): string {
	const length = windowLength(durationSeconds);
	if (length) return length;
	const name = limitName.toLowerCase();
	if (name.startsWith("web")) return "Web";
	if (name.startsWith("premium")) return "Pr";
	if (name.startsWith("monthly")) return "Mo";
	if (name.startsWith("ai credits")) return "AI";
	return (limitName[0] ?? "").toUpperCase() + limitName.slice(1, 2);
}

/** A window's name in the row: its limit and its length (`GLM · 5h`), or the limit alone. */
export function windowLabel(limitName: string, durationSeconds: number | null): string {
	const length = windowLength(durationSeconds);
	return length ? `${limitName} · ${length}` : limitName;
}

/** `32 / 1,000` for an allowance that counts, else nothing. */
export function countText(allowance: ReportedAllowance | undefined): string | null {
	if (!allowance || allowance.unlimited) return null;
	const { entitlement, remaining, creditsUsed } = allowance;
	if (entitlement !== null && entitlement > 0 && creditsUsed !== null) {
		return `${formatCount(creditsUsed)} / ${formatCount(entitlement)}`;
	}
	if (entitlement !== null && entitlement > 0 && remaining !== null) {
		return `${formatCount(Math.max(0, entitlement - remaining))} / ${formatCount(entitlement)}`;
	}
	return null;
}

/** Everything a row, a ring or a popover says of one window. */
export type WindowView = {
	readonly window: UsageWindow;
	readonly timing: UsageWindowTiming;
	/** `GLM · 5h`. */
	readonly label: string;
	/** `5h`, for a ring. */
	readonly short: string;
	/** The share used, 0–100. */
	readonly used: number;
	/** The share of the period elapsed, 0–100, or `null` when the period is unknown. */
	readonly elapsed: number | null;
	readonly pace: UsagePace | null;
	/** `1.2 of 5 hours · 7% used`, `32 / 1,000 · 4.2% used`, `7% used`. */
	readonly value: string;
	/** `7% used`, the value's last part, for a popover's headline. */
	readonly usedText: string;
	readonly resetAt: number | null;
	/** `Fri 17:13`. */
	readonly resetShort: string;
	/** `Fri 17 Jan, 17:13`. */
	readonly resetLong: string | null;
	/** `22m ahead of pace`, `15h 30m behind pace`, `on pace`; empty when unknown. */
	readonly paceText: string;
	/** `limit in 2h 33m`, `limit reached`; `null` when the limit is not reached before the reset. */
	readonly forecastText: string | null;
	/** What is worth a line under the bar: only when the reading is near or past its pace, or the limit is reached. */
	readonly note: string | null;
	readonly tooltip: string;
	readonly style: CSSProperties;
};

/** Derives everything shown of one window at `now`. */
export function describeWindow(window: UsageWindow, allowance: ReportedAllowance | undefined, now: number): WindowView {
	const timing = usageWindowTiming(window, new Date(now));
	const elapsed = timing.elapsedPercent;
	const used = clampPercent(window.usedPercent);
	const pace = usagePace(window.usedPercent, elapsed);
	const limitReached = window.limitReached === true || window.usedPercent >= 100;
	const resetAt = window.resetsAt === null ? null : Date.parse(window.resetsAt);
	const resetAt_ = resetAt !== null && Number.isFinite(resetAt) ? resetAt : null;

	const usedText = `${formatPercent(window.usedPercent)} used`;
	const count = countText(allowance);
	const lead =
		count ??
		(window.durationSeconds !== null && elapsed !== null ? elapsedOf(window.durationSeconds, elapsed) : null);
	const value = lead ? `${lead} · ${usedText}` : usedText;

	const diff = timing.paceDifferenceSeconds;
	const paceText =
		diff === null
			? ""
			: Math.abs(diff) < 60
				? "on pace"
				: `${formatDuration(Math.abs(diff))} ${diff > 0 ? "ahead of" : "behind"} pace`;
	const estimate = estimatedTimeToHitLimitSeconds({ reported: window, timing });
	const forecastText =
		timing.state !== "active"
			? null
			: limitReached
				? "limit reached"
				: Number.isFinite(estimate)
					? `limit in ${formatDuration(estimate)}`
					: null;
	const note =
		limitReached || pace === "caution" || pace === "high"
			? [paceText, forecastText].filter((part) => part !== null && part !== "").join(" · ") || null
			: null;

	const resetLong = resetAt_ === null ? null : formatReset(resetAt_);
	const tooltip = [
		`${windowLabel(window.limitName, window.durationSeconds)}: ${value}${elapsed !== null && window.periodBasis ? " (estimated period)" : ""}`,
		elapsed !== null ? `${formatPercent(elapsed)} of the period elapsed` : null,
		paceText || null,
		forecastText ? `${forecastText[0]?.toUpperCase()}${forecastText.slice(1)}` : null,
		resetLong ? `Resets ${resetLong}` : "Reset not reported",
	]
		.filter((part) => part !== null && part !== "")
		.join("; ");

	return {
		window,
		timing,
		label: windowLabel(window.limitName, window.durationSeconds),
		short: shortWindowLabel(window.limitName, window.durationSeconds),
		used,
		elapsed,
		pace,
		value,
		usedText,
		resetAt: resetAt_,
		resetShort: formatShortReset(resetAt_, now),
		resetLong,
		paceText,
		forecastText,
		note,
		tooltip,
		style: {
			"--used": `${used}%`,
			"--elapsed": `${clampPercent(elapsed ?? 0)}%`,
			"--pace": `var(--semantic-color-text-${pace === "caution" ? "warning" : pace === "high" ? "negative" : "primary"})`,
			"--ring": `var(--semantic-color-${pace === "caution" ? "border-warning" : pace === "high" ? "border-negative" : "background-fill-data-viz-100"})`,
		} as CSSProperties,
	};
}

/** A window's pace, as a meter's semantic names it. */
export function meterSemantic(pace: UsagePace | null): "neutral" | "warning" | "negative" {
	return pace === "caution" ? "warning" : pace === "high" ? "negative" : "neutral";
}

/** What the heading's chip says of an account: its plan when the provider told one, else how it is paid for. */
export function accountChip(account: SubscriptionAccount): { readonly text: string; readonly title: string } {
	const meta = PROVIDER_META[account.provider];
	const plan = account.usage?.plan?.trim();
	if (plan) return { text: words(plan), title: `${meta[0]} ${words(plan)} (${plan})` };
	return { text: meta[1], title: meta[0] };
}

/** The windows a card lists by default: those with a reading; a window never used and without a meter folds away. */
export function shownWindows(windows: readonly UsageWindow[]): UsageWindow[] {
	const shown = windows.filter((w) => w.usedPercent > 0 || !w.meteredFeature || w.limitReached);
	if (shown.length === 0 && windows[0]) shown.push(windows[0]);
	return shown;
}

/** The worst pace among a reading's shown windows, for a ring or a line that sums the account up. */
export function worstPace(views: readonly WindowView[]): UsagePace | null {
	return views.reduce<UsagePace | null>(
		(worst, { pace }) => (pace === null ? worst : worst === null ? pace : RANK[pace] > RANK[worst] ? pace : worst),
		null,
	);
}
const RANK: Record<UsagePace, number> = { "on-track": 0, caution: 1, high: 2 };

/** One line summing an account up for a narrow place: `5h 7% · 7d 21%`, `$84.20`, or nothing. */
export function summarizeAccount(
	account: SubscriptionAccount,
	now: number,
): {
	readonly text: string;
	readonly pace: UsagePace | null;
} {
	const windows = account.usage?.windows ?? [];
	const views = shownWindows(windows)
		.slice(0, 3)
		.map((w) => describeWindow(w, undefined, now));
	if (views.length > 0) {
		return {
			text: views.map((view) => `${view.short} ${formatPercent(view.used)}`).join(" · "),
			pace: worstPace(views),
		};
	}
	const balance = account.usage?.balance;
	if (balance) return { text: formatMoney(balance.currency, balance.available), pace: null };
	return { text: "", pace: null };
}
