import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { it } from "node:test";
import { BACKGROUND_CONTEXT as ctx, until, Workspace } from "@earendil-works/pi-roam/v1";
import { ids, owner, person, testServer, thingsStore, within } from "@earendil-works/pi-roam/v1/testing";
import { type Draft, Mailbox } from "../contract.ts";
import { index, prepare, store } from "../sync.ts";
import { stage } from "./plugins.ts";

it("lets authorized agents and people take turns on shared drafts but never on private working copies", async (t) => {
	const { mail } = await stage(t);
	const server = await testServer({ plugins: [mail] }, ctx);
	t.after(() => server.close(ctx));
	const things = await thingsStore(server.host, ctx);
	const workspace = things.pi;
	const admin = await owner(server, ctx);
	const client = await server.client(admin, ctx);
	const place = client.hold(Workspace, { workspace }, ctx);
	await until(place.state, () => !!place.makeThing, within("make", ctx));
	const { thing } = await place.makeThing!({ kind: Mailbox.name, name: "Mailbox", input: {} }, ctx);
	const me = client.hold(Mailbox.contract, { workspace, thing }, ctx);
	const ann = await person(server, { name: "Ann", in: [workspace], role: "editor" }, ctx);
	const editor = (await server.client(ann, ctx)).hold(Mailbox.contract, { workspace, thing }, ctx);
	const by = { kind: "person", person: admin.person } as const;
	async function agent(role: "viewer" | "editor") {
		const session = ids.session(role);
		await things.setRole({ workspace, party: { kind: "agent", session }, role, source: { kind: "manual" }, by }, ctx);
		const held = (await server.client({ kind: "worker", session }, ctx)).hold(
			Mailbox.contract,
			{ workspace, thing },
			ctx,
		);
		await until(held.state, ({ kind }) => kind === "live" && !!held.status, within(role, ctx));
		return held;
	}
	const writer = await agent("editor");
	const viewer = await agent("viewer");
	await until(me.state, ({ kind }) => kind === "live" && !!me.setAgentDrafts, within("admin", ctx));
	await until(editor.state, ({ kind }) => kind === "live" && !!editor.saveDraft, within("editor", ctx));
	assert.equal(me.agentGetDraft, undefined);
	assert.ok(me.sendDraft);
	assert.ok(me.setSending);
	for (const actor of [editor, writer, viewer]) {
		assert.equal(actor.sendDraft, undefined);
		assert.equal(actor.retryFiling, undefined);
		assert.equal(actor.testSending, undefined);
		assert.equal(actor.setSending, undefined);
	}
	assert.equal(editor.setAgentDrafts, undefined);
	assert.equal(viewer.agentListDrafts, undefined);
	assert.equal(viewer.agentCreateDraft, undefined);
	assert.equal(writer.setAgentDrafts, undefined);
	assert.equal(writer.shareDraft, undefined);
	assert.equal(writer.saveDraft, undefined);
	assert.equal(writer.discardDraft, undefined);
	const root = join(server.dataDir, "server", "catherder.imap-mailboxes", thing);
	await prepare(root);
	for (const sub of ["cur", "new", "tmp"]) await mkdir(join(root, "Maildir", "Inbox", sub), { recursive: true });
	await writeFile(
		join(root, "Maildir", "Inbox", "cur", "100.original:2,S"),
		[
			"From: original@example.org",
			"To: me@example.org, teammate@example.org",
			"Reply-To: support@example.org",
			"Cc: cc@example.org",
			"Bcc: never@example.org",
			"Subject: Question",
			"Message-ID: <source@example.org>",
			"References: <parent@example.org>",
			"Date: Wed, 1 Jan 2025 10:00:00 +0000",
			"",
			"What do you think?",
			"",
		].join("\n"),
	);
	await index(root);
	await store(root, "account.json", {
		host: "test.invalid",
		port: 993,
		user: "me@example.org",
		token: "unused",
		minutes: 0,
	});
	await store(root, "history.json", { last: new Date().toISOString(), attempt: "", error: "" });
	assert.match((await writer.agentCreateDraft!({ text: "Must not appear" }, ctx)).error, /off/);
	const id = randomUUID();
	const draft: Draft = {
		mode: "new",
		to: ["ann@example.org"],
		cc: [],
		bcc: ["team@example.org"],
		from: "me@example.org",
		subject: "Private",
		body: "<p>Our <strong>original</strong> idea</p>",
	};
	assert.equal((await me.saveDraft!({ id, revision: 0, draft }, ctx)).error, "");
	assert.ok((await me.shareDraft!({ id, revision: 1, shared: true }, ctx)).error);
	assert.equal((await me.setAgentDrafts!({ enabled: true }, ctx)).error, "");
	assert.equal((await me.sendDraft!({ id, revision: 1 }, ctx)).outcome, "rejected");
	assert.equal((await me.status!({}, ctx)).agentDrafts, true);
	assert.equal((await me.status!({}, ctx)).organizing, false);
	assert.deepEqual((await writer.agentListDrafts!({}, ctx)).drafts, []);
	assert.ok((await writer.agentGetDraft!({ id }, ctx)).error);
	assert.ok((await writer.agentUpdateDraft!({ id, revision: 1, text: "no" }, ctx)).error);
	assert.equal((await me.shareDraft!({ id, revision: 1, shared: true }, ctx)).error, "");
	assert.equal((await writer.agentListDrafts!({}, ctx)).drafts[0].id, id);
	assert.deepEqual((await editor.listDrafts!({}, ctx)).drafts, []);
	const before = await me.status!({}, ctx);
	const edit = await writer.agentUpdateDraft!({ id, revision: 1, find: "original", replace: "better" }, ctx);
	assert.equal(edit.error, "");
	assert.equal(edit.revision, 2);
	assert.notEqual((await me.status!({}, ctx)).draftVersion, before.draftVersion);
	const updated = await me.loadDraft!({ id }, ctx);
	assert.match(updated.draft!.body!, /<strong>better<\/strong>/);
	assert.deepEqual(updated.draft!.bcc, draft.bcc);
	assert.ok((await me.saveDraft!({ id, revision: 1, draft }, ctx)).error);
	assert.ok((await writer.agentUpdateDraft!({ id, revision: 1, subject: "Old" }, ctx)).error);
	assert.equal((await me.shareDraft!({ id, revision: 2, shared: false }, ctx)).error, "");
	assert.ok((await writer.agentGetDraft!({ id }, ctx)).error);
	assert.ok((await writer.agentUpdateDraft!({ id, revision: 2, subject: "Not allowed" }, ctx)).error);
	const created = await writer.agentCreateDraft!({ subject: "Review", text: "Hello!", to: ["a@example.org"] }, ctx);
	assert.equal(created.error, "");
	const agentId = created.id!;
	const human = await editor.loadDraft!({ id: agentId }, ctx);
	assert.ok(human.shared && human.agentCreated);
	assert.equal(human.draft?.from, "me@example.org");
	assert.equal(
		(
			await editor.saveDraft!(
				{ id: agentId, revision: 1, draft: { ...human.draft!, body: "<p>Human edit</p>" } },
				ctx,
			)
		).error,
		"",
	);
	assert.equal((await writer.agentGetDraft!({ id: agentId }, ctx)).draft?.text, "Human edit");
	const reply = await writer.agentReplyDraft!(
		{ messageId: "source@example.org", replyAll: true, text: "I agree!" },
		ctx,
	);
	assert.equal(reply.error, "");
	const letter = (await me.loadDraft!({ id: reply.id! }, ctx)).draft!;
	assert.equal(letter.subject, "Re: Question");
	assert.equal(letter.inReplyTo, "source@example.org");
	assert.deepEqual(letter.references, ["parent@example.org", "source@example.org"]);
	assert.deepEqual(letter.to, ["support@example.org", "teammate@example.org"]);
	assert.deepEqual(letter.cc, ["cc@example.org"]);
	assert.deepEqual(letter.bcc, []);
	assert.match(letter.body!, /I agree!.*<blockquote>.*What do you think/s);
	assert.ok((await writer.agentReplyDraft!({ messageId: "*", text: "Not a query" }, ctx)).error);
	assert.equal((await me.setAgentDrafts!({ enabled: false }, ctx)).error, "");
	assert.ok((await writer.agentGetDraft!({ id: agentId }, ctx)).error);
	assert.ok((await writer.agentListDrafts!({}, ctx)).error);
	assert.ok((await writer.agentUpdateDraft!({ id: agentId, revision: 2, subject: "Disabled" }, ctx)).error);
	assert.equal((await me.discardDraft!({ id: agentId, revision: 2 }, ctx)).error, "");
	assert.ok((await editor.loadDraft!({ id: agentId }, ctx)).error);
});
