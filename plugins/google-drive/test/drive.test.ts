import assert from "node:assert/strict";
import { it } from "node:test";
import { overDrive, overTools } from "../files.ts";
import { accessIn, scopesFor } from "../services.ts";

it("agent Drive needs both scopes; organize alone is not Drive access", () => {
	const requested = scopesFor(["drive", "docs"]);
	assert.deepEqual(accessIn(requested.filter((scope) => !scope.endsWith("drive.file"))), ["docs"]);
	assert.deepEqual(accessIn(["https://www.googleapis.com/auth/drive"]), ["organize"]);
});

it("keeps shortcut IDs for rename, move and trash while opening the target", async () => {
	const mimeType = "application/pdf";
	const target = { id: "original", mimeType };
	const link = { id: "shortcut", shortcutDetails: { targetId: target.id, targetMimeType: mimeType } };
	const rest = overDrive(
		async (_, ask) =>
			ask?.query?.pageToken ? { files: [target, link] } : { files: [target], nextPageToken: "more" },
		"",
	);
	const mcp = overTools(async () => ({
		kind: "done",
		value: {
			files: [target, { id: link.id, shortcutDetails: { targetFileId: target.id, targetMimeType: mimeType } }],
		},
	}));
	for (const source of [rest, mcp]) {
		const list = await source.list("root");
		assert.equal(list.kind, "files");
		assert.deepEqual(
			list.files.map(({ id, shortcut }) => [id, shortcut]),
			[
				["original", ""],
				["original", "shortcut"],
			],
		);
	}
});
