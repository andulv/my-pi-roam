// The page's derivations: how much of a window has elapsed, the pace bands and a window's pace, a plan's words, and a
// provider's peak hours on the reader's clock. Pure functions.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { EpochMs } from "@earendil-works/pi-roam/v1";
import { monthDays, periodProgress, primaryWindow, shareOf } from "../contract.ts";
import { elapsedParts, pace, paceBands, peakDay, planWords, withinWeek } from "../format.ts";

/** A Thursday, 2026-12-31 12:00:00 UTC. */
const THURSDAY = Date.parse("2026-12-31T12:00:00Z") as EpochMs;
/** Five hours in ms. */
const FIVE_HOURS = 5 * 60 * 60_000;

describe("periodProgress", () => {
	it("a five-hour window runs back from its reset; a weekly one over seven days", () => {
		const window = {
			label: "5-hour limit",
			period: "five_hours" as const,
			used: 0.1,
			resetsAt: (THURSDAY + FIVE_HOURS) as EpochMs,
		};
		assert.equal(periodProgress(window, THURSDAY), 0, "the window just began: nothing elapsed");
		assert.equal(periodProgress(window, THURSDAY + FIVE_HOURS), 1, "about to reset: all elapsed");
		assert.ok(Math.abs((periodProgress(window, THURSDAY + FIVE_HOURS / 2) ?? -1) - 0.5) < 1e-9);
		assert.equal(
			periodProgress({ ...window, period: "week", resetsAt: (THURSDAY + 7 * 86_400_000) as EpochMs }, THURSDAY),
			0,
		);
	});

	it("a monthly window runs from one month before its reset, so one on the first measures that calendar month", () => {
		const resetsAt = Date.parse("2027-01-15T00:00:00Z") as EpochMs;
		const window = { label: "Monthly limit", period: "month" as const, used: 0.2, resetsAt };
		assert.equal(monthDays(resetsAt), 31);
		assert.ok(Math.abs((periodProgress(window, Date.parse("2027-01-01T00:00:00Z")) ?? -1) - 17 / 31) < 1e-9);
	});

	it("a counted window, or one with no reset time, has no placeable period", () => {
		assert.equal(
			periodProgress(
				{ label: "Monthly web searches", period: "month", count: { used: 1, limit: 10 }, resetsAt: THURSDAY },
				THURSDAY,
			),
			undefined,
		);
		assert.equal(
			periodProgress({ label: "5-hour limit", period: "five_hours", used: 0, resetsAt: null }, THURSDAY),
			undefined,
		);
	});
});

describe("elapsedParts", () => {
	it("says hours for a five-hour window and days for a week or a month, each the period's share", () => {
		const close = (
			parts: { unit: string; soFar: number; total: number },
			unit: string,
			soFar: number,
			total: number,
		) => {
			assert.equal(parts.unit, unit);
			assert.equal(parts.total, total);
			assert.ok(Math.abs(parts.soFar - soFar) < 1e-9, `${parts.soFar} is ${soFar}`);
		};
		close(elapsedParts({ label: "", period: "five_hours", resetsAt: null }, 0.56), "hours", 2.8, 5);
		close(elapsedParts({ label: "", period: "week", resetsAt: null }, 0.76), "days", 5.32, 7);
		const resetsAt = Date.parse("2027-01-15T00:00:00Z") as EpochMs;
		close(elapsedParts({ label: "", period: "month", resetsAt }, 0.46), "days", 14.26, 31);
	});
});

describe("pace", () => {
	it("keeps wide bands early in a window and steady ones after the first tenth", () => {
		assert.deepEqual(paceBands(0), { onTrackLimit: 0.15, cautionLimit: 0.4 });
		const halfway = paceBands(0.5);
		assert.ok(Math.abs(halfway.onTrackLimit - 0.45) < 1e-9);
		assert.ok(Math.abs(halfway.cautionLimit - 0.6) < 1e-9);
		assert.equal(pace(0.3, 0.5), "on-track");
		assert.equal(pace(0.5, 0.5), "caution");
		assert.equal(pace(0.9, 0.5), "high");
		assert.equal(pace(0.1, 0.02), "on-track", "an early burst is within the wide first-tenth bands");
		assert.equal(pace(0.2, 0.02), "caution", "but a fifth used in the first tenth is near the pace");
	});
});

describe("primaryWindow", () => {
	const window = (period: "five_hours" | "week" | "month", used: number) => ({
		label: period,
		period,
		used,
		resetsAt: null,
	});

	it("stands the five-hour window first, then the weekly, then the monthly; the most used of equals", () => {
		const reading = {
			windows: [window("week", 0.9), window("five_hours", 0.1), window("month", 0.5)],
			credits: null,
			resets: null,
			spend: null,
			plan: null,
			readAt: THURSDAY,
			error: null,
		};
		const five = primaryWindow(reading);
		assert.equal(five.kind === "window" ? five.window.period : undefined, "five_hours");
		const weekly = { ...reading, windows: [window("month", 0.9), window("week", 0.4)] };
		const week = primaryWindow(weekly);
		assert.equal(
			week.kind === "window" ? week.window.period : undefined,
			"week",
			"the weekly before the monthly, whatever each has used",
		);
	});

	it("stands by the credits without a window, and by none without either", () => {
		const credits = { remaining: 1, total: 2, currency: "USD" };
		const base = { windows: [], resets: null, spend: null, plan: null, readAt: THURSDAY, error: null };
		assert.equal(primaryWindow({ ...base, credits }).kind, "credits");
		assert.deepEqual(primaryWindow({ ...base, credits: null }), { kind: "none" });
		assert.deepEqual(primaryWindow(null), { kind: "none" });
		assert.deepEqual(primaryWindow({ why: "api_key" }), { kind: "none" });
	});

	it("reads a counted window's share from its count", () => {
		assert.equal(shareOf({ label: "x", period: "month", count: { used: 3, limit: 12 }, resetsAt: null }), 0.25);
	});
});

describe("planWords", () => {
	it("names the plans people know and capitalizes the rest", () => {
		assert.equal(planWords("plus"), "Plus");
		assert.equal(planWords("pro_plus"), "Pro+");
		assert.equal(planWords("claude_pro"), "Pro");
		assert.equal(planWords("individual"), "Individual");
	});
});

describe("peakDay", () => {
	/** Z.AI's: weekdays 06:00–10:00 UTC, by the clock at UTC+8. */
	const PEAK = { utcStartHour: 6, hours: 4, weekdaysOnly: true, tzOffsetMinutes: 480, factor: 3 } as const;

	it("places the peak on the reader's clock: 06:00–10:00 UTC is Paris's 07:00–11:00 in winter (UTC+1), on a weekday", () => {
		const paris = 60;
		const { spans, inPeak } = peakDay(PEAK, THURSDAY, paris);
		assert.equal(spans.length, 1);
		assert.equal(new Date(spans[0]?.from ?? 0).toISOString(), "2026-12-31T06:00:00.000Z");
		assert.equal(new Date(spans[0]?.to ?? 0).toISOString(), "2026-12-31T10:00:00.000Z");
		assert.equal(inPeak, false, "12:00 UTC is past the peak");
		assert.equal(peakDay(PEAK, (THURSDAY - 4 * 3_600_000) as EpochMs, paris).inPeak, true, "08:00 UTC is in it");
	});

	it("has no span on a Saturday by the provider's clock, even where it is still Friday", () => {
		const { spans } = peakDay(PEAK, Date.parse("2027-01-02T12:00:00Z") as EpochMs, 0);
		assert.equal(spans.length, 0);
	});
});

describe("withinWeek", () => {
	it("a reset within six days shows as a weekday, one later as a day", () => {
		assert.equal(withinWeek(THURSDAY + 5 * 86_400_000, THURSDAY), true);
		assert.equal(withinWeek(THURSDAY + 7 * 86_400_000, THURSDAY), false);
	});
});
