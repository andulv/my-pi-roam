import assert from "node:assert/strict";
import { it } from "node:test";
import { planEdits, readDoc } from "../docs.ts";

// Docs offsets are one-based UTF-16 positions. An embedded object occupies one too.
const doc = readDoc({
	body: {
		content: [
			{
				startIndex: 1,
				endIndex: 13,
				paragraph: {
					elements: [
						{ textRun: { content: "🎨 " } },
						{ startIndex: 4, endIndex: 5, inlineObjectElement: {} },
						{ textRun: { content: "red red\n" } },
					],
				},
			},
		],
	},
});

it("refuses an ambiguous, missing or overlapping change instead of guessing where to write", () => {
	assert.throws(() => planEdits(doc, [{ find: "red", replace: "blue" }]), /stands 2 times/);
	assert.throws(() => planEdits(doc, [{ remove: "blue" }]), /isn't in the document/);
	assert.throws(() => planEdits(doc, [{ remove: "🎨" }, { find: "red red", replace: "blue" }]), /same text/);
});

it("edits from the end so offsets stay valid and preserves the last paragraph break", () => {
	assert.deepEqual(
		planEdits(doc, [
			{ find: "🎨", replace: "" },
			{ find: "red red", replace: "" },
		]),
		[
			{ deleteContentRange: { range: { startIndex: 5, endIndex: 12 } } },
			{ deleteContentRange: { range: { startIndex: 1, endIndex: 3 } } },
		],
	);
	assert.deepEqual(planEdits(doc, [{ remove: "red red" }]), [
		{ deleteContentRange: { range: { startIndex: 1, endIndex: 12 } } },
	]);
});
