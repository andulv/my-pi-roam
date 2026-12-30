import assert from "node:assert/strict";
import { it } from "node:test";
import type { LiveState } from "@earendil-works/pi-roam/v1/web";
import { activity, type Ledger, totals } from "../status.ts";

it("combines tool and model usage without double-counting reasoning or cache hits", () => {
	const ledger = {
		models: { a: { input: 5, cacheRead: 80, cacheWrite: 5, output: 30, reasoning: 20, cost: { total: 0.25 } } },
		tools: { b: { input: 10, cacheRead: 0, cacheWrite: 0, output: 1, cost: { total: 0.5 } } },
	} as unknown as Ledger;
	assert.deepEqual(totals(ledger), { input: 100, cached: 80, output: 31, reasoning: 20, cost: 0.75 });
	assert.equal(totals(undefined).cost, 0);
});
it("tracks the current activity rather than the last assistant message", () => {
	assert.equal(activity(undefined), "Idle");
	assert.equal(activity({ run: {} } as LiveState), "Working");
	assert.equal(activity({ tools: [{ status: "running" }] } as LiveState), "Using tools");
	assert.equal(activity({ compactions: [{}] } as LiveState), "Compacting");
});
