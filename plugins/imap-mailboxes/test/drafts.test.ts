import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it, type TestContext } from "node:test";
import { setTimeout as pause } from "node:timers/promises";
import { BACKGROUND_CONTEXT as ctx, type Reference, until, Workspace } from "@earendil-works/pi-roam/v1";
import { FileVaultKind } from "@earendil-works/pi-roam/v1/secrets";
import { OneThing } from "@earendil-works/pi-roam/v1/server";
import { ids, owner, person, testServer, thingsStore, within } from "@earendil-works/pi-roam/v1/testing";
import { type Draft, Mailbox } from "../contract.ts";
import { discard, list, load, save } from "../drafts.ts";
import { stage } from "./plugins.ts";

const draft: Draft = {
	mode: "replyAll",
	from: "me@example.org",
	to: ["incomplete"],
	cc: ["Friend <friend@example.org>"],
	bcc: ["hidden@example.org"],
	subject: "Re: Hei!",
	inReplyTo: "original@example.org",
	references: ["first@example.org", "original@example.org"],
	body: "<p>Håper du har det bra!</p><blockquote>Hi</blockquote>",
};

async function directory(t: TestContext) {
	const root = await mkdtemp(join(tmpdir(), "mail-drafts-"));
	t.after(() => rm(root, { recursive: true, force: true }));
	return join(root, "drafts", "person");
}

it("keeps a private, atomic working copy with metadata-only rows and locked forwards", async (t) => {
	const dir = await directory(t);
	const id = randomUUID();
	assert.deepEqual(await list(dir), { drafts: [], error: "" });
	const before = Date.now();
	assert.deepEqual(await save(dir, id, 0, draft), { revision: 1 });
	const path = join(dir, `${id}.json`);
	assert.equal((await stat(dir)).mode & 0o777, 0o700);
	assert.equal((await stat(path)).mode & 0o777, 0o600);
	const { created } = JSON.parse(await readFile(path, "utf8"));
	assert.ok(created >= before && created <= Date.now());
	assert.deepEqual(await list(dir), {
		drafts: [{ id, revision: 1, updated: created, subject: draft.subject, to: draft.to }],
		error: "",
	});
	assert.deepEqual(await load(dir, id), { draft, revision: 1 });
	const forward: Draft = {
		mode: "forward",
		from: draft.from,
		to: [],
		cc: [],
		bcc: [],
		subject: "Fwd: Original",
		body: "<p>See below.</p>",
		omittedFiles: 1,
		forwarded: {
			id: "original",
			date: 1,
			from: draft.from,
			to: "",
			cc: "",
			subject: "Original",
			plain: "Original text",
			html: "<table><tr><td>Original HTML</td></tr></table>",
			files: [{ part: 2, size: 128, name: "file.txt" }],
		},
	};
	await save(dir, id, 1, forward);
	assert.deepEqual(await load(dir, id), { draft: forward, revision: 2 });
	assert.equal(JSON.parse(await readFile(path, "utf8")).created, created);
	await discard(dir, id, 2);
	assert.deepEqual(await readdir(dir), []);
});

it("allows only one writer of a revision, including a competing discard", async (t) => {
	const dir = await directory(t);
	const id = randomUUID();
	for (const revision of [0, 1]) {
		const outcomes = await Promise.allSettled(
			["A", "B"].map((subject) => save(dir, id, revision, { ...draft, subject })),
		);
		assert.equal(outcomes.filter((o) => o.status === "fulfilled").length, 1);
		const winner = outcomes[0].status === "fulfilled" ? "A" : "B";
		assert.deepEqual(await load(dir, id), { draft: { ...draft, subject: winner }, revision: revision + 1 });
		await assert.rejects(save(dir, id, revision, draft), /changed/);
		await assert.rejects(discard(dir, id, revision), /changed/);
	}
	const [removed, written] = await Promise.allSettled([discard(dir, id, 2), save(dir, id, 2, draft)]);
	assert.notEqual(removed.status, written.status);
	if (written.status === "fulfilled") await discard(dir, id, 3);
	await assert.rejects(save(dir, id, 2, draft), /discarded/);
	assert.deepEqual(await readdir(dir), []);
});

it("rejects invalid input, never replaces unreadable data and keeps listing other drafts", async (t) => {
	const dir = await directory(t);
	const id = randomUUID();
	for (const invalid of ["", "../account", "not-a-uuid", `${id}/..`]) {
		await assert.rejects(save(dir, invalid, 0, draft), /Invalid draft ID/);
	}
	await save(dir, id, 0, draft);
	await assert.rejects(save(dir, id, 1, { ...draft, to: [42] } as unknown as Draft), /Invalid draft/);
	assert.deepEqual(await load(dir, id), { draft, revision: 1 });
	const other = randomUUID();
	const path = join(dir, `${other}.json`);
	const good = JSON.parse(await readFile(join(dir, `${id}.json`), "utf8"));
	for (const broken of [
		"PRIVATE malformed JSON",
		"null",
		JSON.stringify(good),
		JSON.stringify({ ...good, id: other, revision: 0 }),
		JSON.stringify({ ...good, id: other, draft: { ...draft, bcc: "PRIVATE" } }),
	]) {
		await writeFile(path, broken);
		await assert.rejects(load(dir, other), /damaged/);
		await assert.rejects(save(dir, other, 0, draft), /damaged/);
		await assert.rejects(save(dir, other, 1, draft), /damaged/);
		await assert.rejects(discard(dir, other, 1), /damaged/);
		assert.equal(await readFile(path, "utf8"), broken);
	}
	const result = await list(dir);
	assert.ok(result.error);
	assert.deepEqual(
		result.drafts.map((row) => row.id),
		[id],
	);
});

it("private per-person and mailbox drafts for human editors and admins work during sync", async (t) => {
	const { mail } = await stage(t);
	// Let the login check pass, then hold a simulated pull open. No IMAP or index process runs.
	const old = process.env.ROAM_MAIL_MBSYNC;
	t.after(() => {
		if (old === undefined) delete process.env.ROAM_MAIL_MBSYNC;
		else process.env.ROAM_MAIL_MBSYNC = old;
	});
	// /tmp is often noexec. Keep the transient executable next to installed tools.
	const bin = await mkdtemp(join(import.meta.dirname, "../node_modules", ".draft-test-"));
	t.after(() => rm(bin, { recursive: true, force: true }));
	const stub = join(bin, "fake-mbsync");
	await writeFile(
		stub,
		`#!/bin/sh
cat <&3 >/dev/null
case " $* " in *' -l '*) exit 0;; esac
touch pulling
while [ -e pulling ]; do sleep 0.05; done
exit 1
`,
		{ mode: 0o700 },
	);
	process.env.ROAM_MAIL_MBSYNC = stub;
	const server = await testServer({ plugins: [mail] }, ctx);
	t.after(() => server.close(ctx));
	const store = await thingsStore(server.host, ctx);
	const workspace = store.pi;
	const admin = await owner(server, ctx);
	const client = await server.client(admin, ctx);
	const place = client.hold(Workspace, { workspace }, ctx);
	await until(place.state, () => !!place.makeThing, within("make", ctx));
	const make = async (name: string) => (await place.makeThing!({ kind: Mailbox.name, name, input: {} }, ctx)).thing;
	const thing = await make("A");
	const own = client.hold(Mailbox.contract, { workspace, thing }, ctx);
	const second = client.hold(Mailbox.contract, { workspace, thing: await make("B") }, ctx);
	const ann = await person(server, { name: "Ann", in: [workspace], role: "participant" }, ctx);
	const hers = (await server.client(ann, ctx)).hold(Mailbox.contract, { workspace, thing }, ctx);
	const session = ids.session("writer");
	const by = { kind: "person", person: admin.person } as const;
	await store.setRole(
		{ workspace, party: { kind: "agent", session }, role: "admin", source: { kind: "manual" }, by },
		ctx,
	);
	const agent = (await server.client({ kind: "worker", session }, ctx)).hold(
		Mailbox.contract,
		{ workspace, thing },
		ctx,
	);
	async function noDrafts(ref: Reference<typeof Mailbox.contract>) {
		await until(ref.state, ({ kind }) => kind === "live", within("read", ctx));
		assert.ok(ref.status);
		assert.equal(ref.listDrafts, undefined);
		assert.equal(ref.loadDraft, undefined);
		assert.equal(ref.saveDraft, undefined);
		assert.equal(ref.discardDraft, undefined);
	}
	await noDrafts(hers);
	await noDrafts(agent);
	assert.equal(agent.sendDraft, undefined);
	assert.equal(agent.retryFiling, undefined);
	assert.equal(agent.setSending, undefined);
	await store.setRole(
		{
			workspace,
			thing,
			party: { kind: "person", person: ann.person },
			role: "editor",
			source: { kind: "manual" },
			by,
		},
		ctx,
	);
	const another = (await server.client(ann, ctx)).hold(Mailbox.contract, { workspace, thing }, ctx);
	for (const ref of [hers, another, own, second])
		await until(ref.state, ({ kind }) => kind === "live" && !!ref.saveDraft, within("compose", ctx));
	assert.equal(hers.configure, undefined);
	assert.equal(hers.setDrafts, undefined);
	assert.equal(agent.setDrafts, undefined);
	await server.host.root(async (c) => {
		await until((await c.get(OneThing, { kind: FileVaultKind.name })).thing, Boolean, within("vault", c));
	}, ctx);
	const root = join(server.dataDir, "server", "catherder.imap-mailboxes", thing);
	const pulling = join(root, "pulling");
	const config = { host: "imap.invalid", user: "fixture", port: 993, minutes: 0, password: "fixture" };
	assert.equal((await own.configure!(config, ctx)).error, "");
	for (let n = 0; n < 200 && !existsSync(pulling); n++) await pause(20);
	assert.ok(existsSync(pulling));
	const id = randomUUID();
	assert.deepEqual(await hers.saveDraft!({ id, revision: 0, draft }, ctx), { revision: 1, error: "" });
	assert.deepEqual(await hers.loadDraft!({ id }, ctx), { revision: 1, draft, error: "" });
	for (const ref of [own, second]) {
		assert.deepEqual(await ref.listDrafts!({}, ctx), { drafts: [], error: "" });
		assert.ok((await ref.loadDraft!({ id }, ctx)).error);
		assert.ok((await ref.discardDraft!({ id, revision: 1 }, ctx)).error);
		assert.deepEqual(await ref.saveDraft!({ id, revision: 0, draft: { ...draft, body: "Different" } }, ctx), {
			revision: 1,
			error: "",
		});
	}
	assert.equal((await own.discardDraft!({ id, revision: 1 }, ctx)).error, "");
	const competing = await Promise.all(
		[hers, another].map((ref, i) =>
			ref.saveDraft!({ id, revision: 1, draft: { ...draft, subject: `Edit ${i}` } }, ctx),
		),
	);
	assert.equal(competing.filter((r) => !r.error).length, 1);
	const latest = await hers.loadDraft!({ id }, ctx);
	assert.equal(latest.revision, 2);
	assert.equal(latest.draft?.subject, `Edit ${competing.findIndex((r) => !r.error)}`);
	assert.ok((await another.discardDraft!({ id, revision: 1 }, ctx)).error);
	assert.match((await own.status!({}, ctx)).phase, /Downloading/);
	await rm(pulling);
	const path = join(root, "drafts", ann.person, `${id}.json`);
	assert.equal(JSON.parse(await readFile(path, "utf8")).draft.body, draft.body);
	await writeFile(path, "PRIVATE corrupt data");
	assert.ok((await hers.listDrafts!({}, ctx)).error);
	const bad = await hers.saveDraft!({ id, revision: 2, draft }, ctx);
	assert.match(bad.error, /damaged/);
	assert.doesNotMatch(bad.error, /PRIVATE|\.json/);
	assert.equal(await readFile(path, "utf8"), "PRIVATE corrupt data");
});
