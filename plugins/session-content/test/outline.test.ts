import assert from "node:assert/strict";
import { it } from "node:test";
import { INPUT_ENTRY } from "@earendil-works/pi-roam/v1/harness";
import { ChatEntry } from "@earendil-works/pi-roam/v1/sessions";
import type { EntryRecord } from "@earendil-works/pi-roam/v1/web";
import { append, empty } from "../outline.ts";

const text = (text: string) => ({ type: "text", text });
const records = [
	{
		id: 1,
		kind: INPUT_ENTRY,
		data: { chat: { messages: 1 }, mentions: [{ blocks: 1 }] },
		model: [
			{
				role: "user",
				timestamp: 1000,
				content: [text("sender"), text("digest"), text("My\n question"), text("mention expansion")],
			},
		],
	},
	{
		id: 5,
		kind: "pi.assistant",
		model: [
			{
				role: "assistant",
				timestamp: 1100,
				content: [text("Working"), { type: "toolCall" }],
				usage: { input: 5, cacheRead: 20, cacheWrite: 1, output: 7, cost: { total: 0.1 } },
			},
		],
	},
	{ id: 6, kind: "pi.tool-result", model: [{ role: "toolResult", isError: true, timestamp: 1300 }] },
	{ id: 8, kind: ChatEntry.kind, data: { said: "Chat message", sentAt: 1450 } },
	{ id: 10, kind: "pi.compaction" },
	{
		id: 15,
		kind: "pi.assistant",
		model: [
			{
				role: "assistant",
				timestamp: 1500,
				durationMs: 2500,
				content: [{ type: "thinking", thinking: "secret" }, text("## **Finished**\nmore")],
			},
		],
	},
	{ id: 18, kind: "pi.user", model: [{ role: "user", timestamp: 5000, content: "Next question" }] },
] as unknown as EntryRecord[];

it("keeps chat and context markers separate from an ongoing turn", () => {
	const result = append(empty, records);
	assert.equal(result.count, 3);
	assert.deepEqual(result.rows[0], {
		id: 1,
		number: 1,
		title: "My question",
		start: 1000,
		end: 4000,
		answer: "Finished",
		rounds: 2,
		calls: 1,
		failed: 1,
		input: 26,
		cached: 20,
		output: 7,
		cost: 0.1,
	});
	assert.equal(result.rows[1].id, 8);
	assert.deepEqual(result.rows[2], { id: 10, marker: "Context compacted" });
	assert.equal(result.active?.title, "Next question");
});

it("handles overlapping history pages and repeated live updates without mutating the prefix", () => {
	const all = append(empty, records);
	for (let n = 1; n <= records.length; n++) {
		const prefix = append(empty, records.slice(0, n));
		const snapshot = structuredClone(prefix);
		assert.deepEqual(append(prefix, records.slice(n - 1)), all);
		assert.deepEqual(prefix, snapshot);
	}
});

it("counts prompts separately from chat, tools, attachments and compactions", () => {
	assert.deepEqual(append(empty, records).stats, {
		turns: 2,
		replies: 2,
		tools: 1,
		failures: 1,
		attachments: 1,
		compactions: 1,
	});
});

it("keeps agent exchanges compact and out of user numbering across pages", () => {
	const input = (id: number, kind: string, main = false) =>
		({
			id,
			kind: INPUT_ENTRY,
			data: { author: { kind, name: "Reviewer", main } },
			model: [{ role: "user", content: [text("sender block"), text("Check\nthese changes")] }],
		}) as unknown as EntryRecord;
	const prefix = append(empty, [
		input(1, "person"),
		input(2, "agent"),
		input(3, "conversation", true),
		input(4, "conversation"),
		input(5, "subagent"),
	]);
	const result = append(prefix, [records[5], records[6]]);
	assert.equal(result.count, 6);
	assert.equal(result.userCount, 2);
	assert.deepEqual(
		result.rows.map((row) => ("sender" in row ? row.sender : "number" in row ? row.number : null)),
		[1, "Session · Reviewer", "Main agent · Reviewer", "Subagent · Reviewer", "Subagent · Reviewer", 2],
	);
	assert.deepEqual(result.rows[1], { id: 2, sender: "Session · Reviewer", title: "Check these changes" });
	assert.equal("answer" in result.rows[0] && result.rows[0].answer, "Finished");
});
