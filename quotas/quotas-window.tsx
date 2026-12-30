// One window of a provider's card: its title and value on one line (a time-bounded window says how much of its period
// has elapsed, "0.9 of 5 hours - 1% used"; a counted one its count, "0 / 1,000"), the bar with its reset time beside
// it, and its notes (a scoped window's share of the weekly limit, a limit reached, a period not started). Nothing is
// invented: an absent reset time shows none, and a window the provider didn't tell of isn't drawn at all.

import { RefreshIcon } from "@earendil-works/pi-roam/v1/web";
import type { QuotaWindow as Window } from "./contract.ts";
import { elapsed, elapsedParts, paceOf, usedShare, withinWeek } from "./format.ts";
import styles from "./quotas.module.css";
import { type Say, useSay } from "./say.ts";
import { UsageBar } from "./usage-bar.tsx";

/** A window as a row of its card, at `now`. */
export function QuotaWindow({ now, window }: { readonly now: number; readonly window: Window }) {
	const t = useSay();
	const period = elapsed(window, now);
	const pace = paceOf(window, now);
	const value = valueWords(window, period, t);
	const reset =
		window.resetsAt === null ? null : (
			<time
				className={styles.reset}
				dateTime={new Date(window.resetsAt).toISOString()}
				title={t("resetsAt", window.resetsAt)}
			>
				<RefreshIcon />
				{t(withinWeek(window.resetsAt, now) ? "resetShort" : "resetDay", window.resetsAt)}
			</time>
		);
	return (
		<div className={styles.window} data-quotas-window={window.label}>
			<div className={styles.windowHead}>
				<span className={styles.label}>{window.label}</span>
				<b className={valueClass(window, pace)}>{value}</b>
			</div>
			<div className={styles.barLine}>
				<UsageBar elapsed={period} label={window.label} pace={pace} used={usedShare(window)} />
				{reset}
			</div>
			{window.allowanceOfWeekly === undefined ? null : (
				<p className={styles.note}>{t("allowance", window.allowanceOfWeekly)}</p>
			)}
			{window.limited === true ? <p className={styles.note}>{t("limited")}</p> : null}
			{window.started === false ? <p className={styles.note}>{t("notStarted")}</p> : null}
		</div>
	);
}

/** The window's value: its share used with the elapsed period before it, or its count. */
function valueWords(window: Window, period: number | undefined, t: Say): string {
	if (window.count !== undefined) return t("countUsed", window.count.used, window.count.limit);
	const used = t("usedPercent", usedShare(window) * 100);
	if (period === undefined || window.resetsAt === null) return used;
	const parts = elapsedParts(window, period);
	return t(parts.unit === "hours" ? "elapsedHours" : "elapsedDays", parts.soFar, parts.total, used);
}

/** The value's colour: a limit reached, or its pace, else the text's own. */
function valueClass(window: Window, pace: ReturnType<typeof paceOf>): string {
	if (window.limited === true) return `${styles.value} ${styles.valueLimited}`;
	const byPace = pace === "caution" ? styles.valueCaution : pace === "high" ? styles.valueHigh : undefined;
	return byPace === undefined ? styles.value : `${styles.value} ${byPace}`;
}
