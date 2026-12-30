import type { AssistantMessage, LiveState } from "@earendil-works/pi-roam/v1/web";

type Buckets = Record<string, AssistantMessage["usage"]>;
export type Ledger = { models: Buckets; tools: Buckets };

// Use the conversation ledger, not the sum of the outline's model calls:
// summarization, cache refreshes and tools may report additional usage.
export function totals(ledger: Ledger | undefined) {
	const sum = { input: 0, cached: 0, output: 0, reasoning: 0, cost: 0 };
	if (ledger)
		for (const bucket of [ledger.models, ledger.tools]) {
			for (const usage of Object.values(bucket)) {
				sum.input += usage.input + usage.cacheRead + usage.cacheWrite;
				sum.cached += usage.cacheRead;
				sum.output += usage.output;
				sum.reasoning += usage.reasoning ?? 0;
				sum.cost += usage.cost.total;
			}
		}
	return sum;
}

export function activity(live: LiveState | undefined) {
	if (live?.compactions?.length) return "Compacting";
	if (live?.generation?.retry) return "Retrying";
	if (live?.tools?.some((tool) => tool.status !== "done")) return "Using tools";
	if (live?.run) return "Working";
	if (live?.runFailure) return live.runFailure.reason === "aborted" ? "Stopped" : "Interrupted";
	return "Idle";
}
