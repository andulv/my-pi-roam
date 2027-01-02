import assert from "node:assert/strict";
import { it } from "node:test";
import type { Draft } from "../contract.ts";
import { outgoing } from "../mime.ts";
import { MailError } from "../process.ts";
import type { Account } from "../sync.ts";

const account: Account = {
	host: "imap.example.invalid",
	port: 993,
	user: "login",
	email: "me@example.invalid",
	minutes: 0,
	token: "unused",
};
const draft: Draft = {
	mode: "reply",
	from: account.email!,
	to: ['"Smith, Jo" <jo@example.invalid>'],
	cc: ["Åse <ase@example.invalid>"],
	bcc: ["hidden@example.invalid", "Another hidden recipient with a long name <other@example.invalid>"],
	inReplyTo: "old@example.invalid",
	subject: "Example",
	body: "<p>Bcc: body</p><p>.</p>",
};

it("builds one immutable message, removing only the folded Bcc header for SMTP", async () => {
	const { id, from, to, sent, wire } = await outgoing(account, draft);
	assert.equal(from, account.email);
	assert.deepEqual(to, [
		"jo@example.invalid",
		"ase@example.invalid",
		"hidden@example.invalid",
		"other@example.invalid",
	]);
	assert.ok(sent.includes(`Message-ID: <${id}>`));
	assert.ok(sent.includes("In-Reply-To: <old@example.invalid>"));
	assert.ok(/\r\nBcc: hidden@example\.invalid,[^\r]*\r\n[ \t]/.test(sent.toString()));
	assert.ok(!wire.includes("hidden") && !wire.includes("other@example.invalid") && wire.includes("Bcc: body"));
	assert.ok(sent.toString().replace(/\r\nBcc:[^\r]*(?:\r\n[ \t][^\r]*)*/, "") === wire.toString());
	const blind = await outgoing(account, { ...draft, to: [], cc: [] });
	assert.equal(blind.to.length, 2);
	assert.ok(!blind.wire.includes("hidden"));
});

it("won't guess at recipients, accept another sender or inject headers", async () => {
	for (const value of [
		"",
		"unfinished@",
		"a..b@example.invalid",
		"a@-bad.invalid",
		"ok@example.invalid, bad",
		"a@b.c <d@e.f>",
		"a@b.c\r\nBcc: b@c.d",
	])
		await assert.rejects(outgoing(account, { ...draft, bcc: [value] }), MailError);
	for (const patch of [
		{ to: [], cc: [], bcc: [] },
		{ from: "other@example.invalid" },
		{ subject: "foo\nbar" },
		{ references: ["bad\rheader"] },
	])
		await assert.rejects(outgoing(account, { ...draft, ...patch }), MailError);
});
