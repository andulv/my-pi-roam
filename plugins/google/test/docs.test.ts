import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { type Edit, outline, planEdits, readDoc } from "../docs.ts";
import { FakeDoc } from "./fake-doc.ts";

const plan = () =>
	new FakeDoc(
		{ text: "Plan 2027", named: "HEADING_1" },
		{ text: "We start in March with two people.", style: { italic: true } },
		{ text: "Order chairs", list: "BULLET 0" },
		{ text: "Paint walls", list: "BULLET 0" },
		{ text: "Costs", named: "HEADING_2" },
		{ text: "About 40 000 kr." },
	);
function edited(doc: FakeDoc, ...edits: Edit[]): string[] {
	doc.apply(planEdits(readDoc(doc.answer()), edits));
	return doc.show();
}

describe("edit_doc", () => {
	it("replaces words in their own style and leaves the rest alone", () => {
		const lines = edited(plan(), { find: "March", replace: "early April" }, { find: "40 000", replace: "" });
		assert.equal(lines[1], "<italic:We start in early April with two people.>");
		assert.equal(lines[5], "About  kr.");
		assert.equal(lines.length, 6);
	});

	it("writes Markdown after a list item without taking on its list, and nests lists", () => {
		const lines = edited(plan(), {
			after: "Paint walls",
			markdown:
				"## Who\n\nAnna leads. **Bo** paints, see [the *list*](https://example.com/a).\nMore on it.\n\n- one\n  - two **bold**\n- three\n\n1. first\n2. second",
		});
		assert.deepEqual(lines.slice(3), [
			"(BULLET 0) Paint walls",
			"HEADING_2 Who",
			"Anna leads. <bold:Bo> paints, see <link:the ><italic+link:list>. More on it.",
			"(BULLET 0) one",
			"(BULLET 1) two <bold:bold>",
			"(BULLET 0) three",
			"(NUMBERED 0) first",
			"(NUMBERED 0) second",
			"HEADING_2 Costs",
			"About 40 000 kr.",
		]);
	});

	it("applies several edits at once, in the order given at one place", () => {
		const lines = edited(
			plan(),
			{ after: "Costs", markdown: "First." },
			{ find: "Plan 2027", replace: "Plan 2028" },
			{ after: "Costs", markdown: "Second." },
			{ remove: "Order chairs" },
			{ after: "END", markdown: "The *end*." },
		);
		assert.deepEqual(lines, [
			"HEADING_1 Plan 2028",
			"<italic:We start in March with two people.>",
			"(BULLET 0) Paint walls",
			"HEADING_2 Costs",
			"First.",
			"Second.",
			"About 40 000 kr.",
			"The <italic:end>.",
		]);
	});

	it("fills an empty document from its first line, and empties the last paragraph rather than its line break", () => {
		assert.deepEqual(edited(new FakeDoc({ text: "" }), { after: "END", markdown: "# Title\n\nText" }), [
			"HEADING_1 Title",
			"Text",
		]);
		assert.equal(edited(plan(), { remove: "About 40 000 kr." }).at(-1), "");
	});

	it("counts positions as Google does, also behind an emoji", () => {
		const doc = readDoc({
			body: {
				content: [
					{
						startIndex: 1,
						endIndex: 9,
						paragraph: {
							elements: [
								{ startIndex: 1, endIndex: 4, textRun: { content: "🎨 " } },
								{ startIndex: 4, endIndex: 5, inlineObjectElement: {} },
								{ startIndex: 5, endIndex: 9, textRun: { content: "red\n" } },
							],
						},
					},
				],
			},
		});
		assert.deepEqual(planEdits(doc, [{ find: "red", replace: "" }]), [
			{ deleteContentRange: { range: { startIndex: 5, endIndex: 8 } } },
		]);
	});

	it("changes nothing when an edit doesn't fit", () => {
		const doc = readDoc(plan().answer());
		const refused = (...edits: Edit[]) => assert.throws(() => planEdits(doc, edits), /./, JSON.stringify(edits));
		refused({ find: "May", replace: "June" });
		refused({ find: "a", replace: "b" });
		refused({ find: "", replace: "b" });
		refused({ remove: "Costs" }, { find: "Costs", replace: "Price" });
		refused({ after: "Costs", markdown: "| a | b |\n|---|---|" });
		assert.throws(() => planEdits(doc, [{ find: "a", replace: "b" }]), /stands \d+ times/);
	});

	it("outlines tabs, tables and styles in a line each", () => {
		const cell = (startIndex: number, content: string) => ({
			content: [
				{
					startIndex,
					endIndex: startIndex + content.length,
					paragraph: { elements: [{ startIndex, endIndex: startIndex + content.length, textRun: { content } }] },
				},
			],
		});
		const tab = (tabId: string, content: unknown[]) => ({
			tabProperties: { tabId, title: `Tab ${tabId}` },
			documentTab: { body: { content } },
		});
		const table = {
			startIndex: 1,
			endIndex: 12,
			table: { tableRows: [{ tableCells: [cell(4, "a\n"), cell(7, "b\n")] }] },
		};
		assert.equal(
			outline(
				readDoc({
					content: { tabs: [{ ...tab("t.0", [table]), childTabs: [tab("t.1", cell(1, "x\n").content)] }] },
				}),
			),
			'# tab t.0 "Tab t.0"\n4-6 [0,0] a\n7-9 [0,1] b\n# tab t.1 "Tab t.1"\n1-3 x',
		);
		assert.match(outline(readDoc(plan().answer())), /^1-11 HEADING_1 Plan 2027\n11-46 We start/);
	});
});
