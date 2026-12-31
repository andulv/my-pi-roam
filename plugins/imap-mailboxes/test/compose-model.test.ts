import assert from "node:assert/strict";
import { it } from "node:test";
import { addressKey, parseAddresses, prepareCompose } from "../compose-model.ts";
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

it("splits pasted lists outside quoted names and comments, keeping incomplete chips", () => {
	const named = String.raw`"Ås, \"Ole\", Jr." <OLE@example.org>`;
	const other = "jo@example.org (Jo, Sales)";
	assert.deepEqual(parseAddresses(` Friends: ${named}, ${other}; Bo\r\n Pat, ,`), [named, other, "Bo", "Pat"]);
	assert.equal(addressKey(named), "ole@example.org");
	assert.equal(addressKey(other), "jo@example.org");
	assert.equal(addressKey(" Jo@Example.org "), "jo@example.org");
	assert.deepEqual(parseAddresses('"Ås, Ol'), ['"Ås, Ol']);
});

it("replies only to Reply-To and appends the parent ID without changing the original references", () => {
	assert.deepEqual(prepareCompose("reply", me, message), {
		to: [message.replyTo],
		cc: [],
		bcc: [],
		subject: "Re: Project update",
		inReplyTo: message.id,
		references: ["first@example.org", message.id],
	});
	assert.deepEqual(message.references, ["first@example.org"]);
});

it("falls back to From and avoids duplicate reply prefixes and parent IDs", () => {
	const reply = prepareCompose("reply", me, {
		...message,
		replyTo: " ",
		subject: " RE: Re: Project update",
		references: [message.id],
	});
	assert.deepEqual(reply.to, [message.from]);
	assert.equal(reply.subject, "Re: Project update");
	assert.deepEqual(reply.references, [message.id]);
});

it("does not turn Notmuch's synthetic local ID into a message header", () => {
	const reply = prepareCompose("reply", me, { ...message, id: `notmuch-sha1-${"a".repeat(40)}` });
	assert.equal(reply.inReplyTo, undefined);
	assert.deepEqual(reply.references, message.references);
});

it("reply all keeps visible To and Cc, removing self and duplicates across all fields", () => {
	const reply = prepareCompose("replyAll", me, message);
	assert.deepEqual(reply.to, [message.replyTo, "Sue <sue@example.org>"]);
	assert.deepEqual(reply.cc, ["Jo <jo@example.org>"]);
	assert.deepEqual(reply.bcc, []);
});

it("replies to the visible recipients of sent mail without inferring hidden recipients", () => {
	const sent = {
		...message,
		from: "ALIAS@example.org",
		replyTo: undefined,
		to: "Me <me@example.org>, jane@example.org",
	};
	assert.deepEqual(prepareCompose("reply", me, sent).to, ["jane@example.org"]);
	const hidden = { ...sent, to: "Undisclosed recipients:;", cc: "" };
	assert.deepEqual(prepareCompose("replyAll", me, hidden).to, []);
});

it("new mail and forwards inherit no recipients or threading headers", () => {
	const blank = { to: [], cc: [], bcc: [], subject: "" };
	assert.deepEqual(prepareCompose("new", me), blank);
	assert.deepEqual(prepareCompose("forward", me, { ...message, subject: "Fw: FWD: Project update" }), {
		...blank,
		subject: "Fwd: Project update",
	});
});
