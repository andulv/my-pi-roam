import assert from "node:assert/strict";
import { it } from "node:test";
import { prepareCompose } from "../compose-model.ts";
import type { Letter } from "../contract.ts";

const me = ["Me <me@example.org>", "alias@example.org"];
const message: Letter = {
	id: "parent@example.org",
	from: "Peter <peter@example.org>",
	replyTo: '"Hansen, Peter" <reply@example.org>',
	to: "me@example.org, Sue <sue@example.org>, REPLY@example.org",
	cc: "Other Me <ALIAS@example.org>, sue@example.org, Jo <jo@example.org>",
	subject: "Project update",
	references: ["first@example.org"],
	date: 0,
	plain: "",
	html: "",
	files: [],
};

it("reply and reply-all respect Reply-To, exclude both of my addresses and deduplicate across To and Cc", () => {
	assert.deepEqual(prepareCompose("reply", me, message).to, [message.replyTo]);
	const all = prepareCompose("replyAll", me, message);
	assert.deepEqual(all.to, [message.replyTo, "Sue <sue@example.org>"]);
	assert.deepEqual(all.cc, ["Jo <jo@example.org>"]);
	assert.deepEqual(all.bcc, []);
});

it("does not infer blind recipients from sent mail or leak recipients and threading on forward", () => {
	const sent = { ...message, from: me[1], replyTo: undefined, to: "Undisclosed recipients:;", cc: "" };
	assert.deepEqual(prepareCompose("replyAll", me, sent).to, []);
	assert.deepEqual(prepareCompose("forward", me, message), {
		to: [],
		cc: [],
		bcc: [],
		subject: "Fwd: Project update",
	});
});
