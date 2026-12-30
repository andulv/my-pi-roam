// The kept readings: a good one answers for five minutes, a failed one for one; a failure keeps the last good figures
// at that read's time for a quarter of an hour at most, a window only until it starts again; a read under way is shared;
// a source's "unavailable" goes through as what it is; and a reading reaches a page within the schema's bounds. The
// clock is the test's.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { EpochMs } from "@earendil-works/pi-roam/v1";
import type { QuotaRead } from "../contract.server.ts";
import { checked, FRESH_MS, KEPT_MS, RETRY_MS, Readings, Unavailable } from "../readings.ts";

/** A reading fixed at `resetsAt`: one window, a quarter used. */
function reading(resetsAt: number): Extract<QuotaRead, { kind: "reading" }> {
	return {
		kind: "reading",
		windows: [{ label: "5-hour limit", period: "five_hours", used: 0.25, resetsAt: resetsAt as EpochMs }],
		credits: null,
		resets: null,
		spend: null,
		plan: null,
		peakPricing: null,
	};
}

/** A clock the test moves. */
function clock(start = 1_000_000) {
	let now = start;
	return {
		now: () => now,
		advance: (ms: number) => {
			now += ms;
		},
	};
}

describe("Readings", () => {
	it("asks the source once while a reading is fresh, however many callers ask", async () => {
		const time = clock();
		const readings = new Readings(time.now);
		let asks = 0;
		const read = async () => {
			asks += 1;
			return reading(time.now() + 1_000);
		};
		const [a, b] = await Promise.all([readings.reading("k", read), readings.reading("k", read)]);
		assert.equal(asks, 1);
		assert.deepEqual(a, b);
		time.advance(FRESH_MS - 1);
		await readings.reading("k", read);
		assert.equal(asks, 1, "still fresh");
		time.advance(2);
		await readings.reading("k", read);
		assert.equal(asks, 2, "stale: asked again");
	});

	it("a failure answers the last good figures at their own time beside the error, kept for a quarter of an hour and a window only until its reset", async () => {
		const time = clock();
		const readings = new Readings(time.now);
		const goodAt = time.now();
		let fail = false;
		const read = async (): Promise<QuotaRead> => {
			if (fail) throw new Error("the provider couldn't be reached");
			return reading(time.now() + 10 * 60_000);
		};
		await readings.reading("k", read);
		fail = true;
		time.advance(FRESH_MS);
		const failed = await readings.reading("k", read);
		assert.equal(failed.error, "the provider couldn't be reached");
		assert.equal(failed.readAt, goodAt, "the figures' time, not the failure's");
		assert.equal(failed.windows.length, 1, "the last good window is still told");
		time.advance(RETRY_MS + 10 * 60_000);
		const pastReset = await readings.reading("k", read);
		assert.equal(pastReset.windows.length, 0, "a window that started again since is not what it was");
		assert.equal(pastReset.readAt, time.now(), "with no figures left, the failure's time");
		time.advance(KEPT_MS);
		fail = false;
		const recovered = await readings.reading("k", read);
		assert.equal(recovered.error, null);
		assert.equal(recovered.readAt, time.now());
	});

	it("shares a read under way and keeps its answer for the next holder", async () => {
		const readings = new Readings();
		let release: (value: QuotaRead) => void = () => {};
		let asks = 0;
		const read = () => {
			asks += 1;
			return new Promise<QuotaRead>((resolve) => {
				release = resolve;
			});
		};
		const first = readings.reading("k", read);
		const second = readings.reading("k", read);
		assert.equal(asks, 1);
		release(reading(Date.now() + 1_000));
		assert.deepEqual(await first, await second);
		assert.equal((await readings.reading("k", read)).windows.length, 1);
		assert.equal(asks, 1, "the kept reading answers");
	});

	it("refresh asks again whatever was kept", async () => {
		const readings = new Readings();
		let asks = 0;
		const read = async () => {
			asks += 1;
			return reading(Date.now() + 1_000);
		};
		await readings.reading("k", read);
		await readings.reading("k", read, true);
		assert.equal(asks, 2);
	});

	it("a source's unavailable answer is thrown through as what it is, never kept as a reading", async () => {
		const readings = new Readings();
		const read = async (): Promise<QuotaRead> => ({ kind: "unavailable", why: { why: "api_key" } });
		await assert.rejects(
			readings.reading("k", read),
			(error: unknown) => error instanceof Unavailable && error.why.why === "api_key",
		);
	});

	it("keeps a reading within the schema's bounds", () => {
		const now = 1_700_000_000_000;
		const checkedNow = checked(
			{
				kind: "reading",
				windows: [
					{
						label: "x".repeat(300),
						period: "week",
						used: 1.5,
						resetsAt: 1_700_000_000_000.7 as EpochMs,
						model: "m".repeat(200),
					},
					{ label: "no figures", period: "week", resetsAt: null },
				],
				credits: null,
				resets: {
					availableCount: 2.4,
					nearestExpiry: 1_700_000_000_000.2 as EpochMs,
					grants: [{ label: "y".repeat(100), expiresAt: 1_700_000_000_000.9 as EpochMs }],
				},
				spend: null,
				plan: { id: "p".repeat(100), detail: "d".repeat(100) },
				peakPricing: null,
			},
			now,
		);
		assert.equal(checkedNow.windows.length, 1, "a window with no figures is left out");
		assert.equal(checkedNow.windows[0]?.label.length, 200);
		assert.equal(checkedNow.windows[0]?.used, 1);
		assert.equal(checkedNow.windows[0]?.resetsAt, now + 1, "rounded");
		assert.equal(checkedNow.windows[0]?.model?.length, 100);
		assert.equal(checkedNow.resets?.availableCount, 2);
		assert.equal(checkedNow.resets?.nearestExpiry, now);
		assert.equal(checkedNow.resets?.grants?.[0]?.label.length, 80);
		assert.equal(checkedNow.plan?.id.length, 60);
		assert.equal(checkedNow.readAt, now);
	});
});
