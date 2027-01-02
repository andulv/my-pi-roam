import assert from "node:assert/strict";
import test from "node:test";
import { previewOf } from "./sent.ts";

const session = "01a2c3c7-40ad-74a9-80eb-25232f7715d2";
const cut = (args: object, at = 197) => ({ kind: "cut", text: `${JSON.stringify(args).slice(0, at)}...` }) as const;

test("whole arguments show as they are", () => {
	assert.deepEqual(previewOf({ kind: "object", value: { session, message: "Hi\n**there**" } }), {
		to: session,
		message: "Hi\n**there**",
	});
	assert.deepEqual(previewOf({ kind: "object", value: {} }), { message: "" });
});

test("cut arguments keep the recipient and readable text, wherever the cut falls", () => {
	const message = `Line "one"\n\\path\té ${"word ".repeat(80)}`;
	for (let at = 60; at < 260; at++) {
		const preview = previewOf(cut({ session, message }, at));
		assert.equal(preview.to, session);
		assert.ok(preview.message.endsWith("…"));
		assert.ok(message.startsWith(preview.message.slice(0, -1)), `${at}: ${preview.message}`);
	}
	// The message first: the recipient is past the cut.
	const first = previewOf(cut({ message, session }));
	assert.equal(first.to, undefined);
	assert.ok(first.message.startsWith('Line "one"\n'));
});
