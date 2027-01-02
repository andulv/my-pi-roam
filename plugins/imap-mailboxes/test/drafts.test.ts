import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it, type TestContext } from "node:test";
import * as agent from "../agent-drafts.ts";
import type { Draft } from "../contract.ts";
import { retireSentDraft } from "../draft-sync.ts";
import * as drafts from "../drafts.ts";
import { createFolder } from "../organize.ts";
import { MailError } from "../process.ts";
import { deliver } from "../submission.ts";
import { type Account, prepare } from "../sync.ts";

const from = "owner@example.org";
const draft: Draft = {
	mode: "new",
	from,
	to: ["review@example.org"],
	bcc: ["hidden@example.org"],
	cc: [],
	subject: "Hello",
	body: "<p>Original</p>",
};
const settings = { host: "smtp.example.org", port: 587, sentFolder: "" };
async function fixture(t: TestContext) {
	const root = await mkdtemp(join(tmpdir(), "mail-drafts-"));
	t.after(() => rm(root, { recursive: true, force: true }));
	const ref = { dir: join(root, "drafts", "owner"), id: randomUUID() };
	const config: Account = {
		user: from,
		host: "imap.example.org",
		port: 993,
		token: "",
		minutes: 0,
		sending: settings,
	};
	await drafts.save(ref.dir, ref.id, 0, draft);
	return { root, ref, config };
}

it("lets people and agents edit mailbox drafts in place without changing who created them", async (t) => {
	const { root, ref, config } = await fixture(t);
	const { dir, id } = ref;
	assert.equal(await drafts.resolveDir(root, id), dir);
	await agent.update(root, config, id, 1, { subject: "Edited" });
	assert.deepEqual(await drafts.load(dir, id), { draft: { ...draft, subject: "Edited" }, revision: 2 });
	const created = await agent.create(root, config, { subject: "New" });
	const target = await drafts.resolveDir(root, created.id);
	assert.equal(target, drafts.draftDir(root));
	assert.equal((await drafts.save(target, created.id, 1, draft)).agentCreated, true);
	const mailbox = await drafts.forMailbox(root);
	assert.equal(mailbox.drafts.length, 2);
	assert.deepEqual(await drafts.forAgent(root), mailbox);
});

it("uses one directory for new drafts and rejects ambiguous IDs", async (t) => {
	const { root, ref } = await fixture(t);
	const dir = await drafts.resolveDir(root, randomUUID());
	assert.equal(dir, drafts.draftDir(root));
	await drafts.save(dir, ref.id, 0, draft);
	await assert.rejects(drafts.resolveDir(root, ref.id), /Ambiguous/);
});

it("allows one writer per revision and never overwrites a damaged draft", async (t) => {
	const {
		ref: { dir, id },
	} = await fixture(t);
	const edits = await Promise.allSettled(["A", "B"].map((subject) => drafts.save(dir, id, 1, { ...draft, subject })));
	assert.equal(edits.filter((x) => x.status === "fulfilled").length, 1);
	await assert.rejects(drafts.discard(dir, id, 1), /changed/);
	assert.equal((await drafts.load(dir, id)).revision, 2);
	const path = join(dir, `${id}.json`);
	await writeFile(path, "unfinished JSON");
	await assert.rejects(drafts.save(dir, id, 2, draft), /damaged/);
	assert.equal(await readFile(path, "utf8"), "unfinished JSON");
});

const never = async (): Promise<never> => {
	throw new Error("unexpected transport call");
};
it("submits the reviewed revision only once, locking it against edits, discard and duplicate clicks", async (t) => {
	const { root, ref, config } = await fixture(t);
	const { dir, id } = ref;
	let calls = 0;
	const gate = Promise.withResolvers<void>();
	const entered = Promise.withResolvers<void>();
	const transport = {
		submit: async () => {
			calls++;
			entered.resolve();
			await gate.promise;
			return "accepted" as const;
		},
		push: never,
	};
	await assert.rejects(deliver(root, config, ref, 2, false, transport), /changed/);
	const task = deliver(root, config, ref, 1, false, transport);
	await entered.promise;
	assert.equal((await drafts.load(dir, id)).submission, "submitting");
	await assert.rejects(drafts.save(dir, id, 1, draft), /submitted/);
	await assert.rejects(drafts.discard(dir, id, 1), /sending/);
	assert.deepEqual((await drafts.forAgent(root)).drafts, []);
	await assert.rejects(agent.get(root, config, id), /submitted/);
	assert.equal((await deliver(root, config, ref, 1, false, transport)).outcome, "unknown");
	gate.resolve();
	assert.equal((await task).outcome, "filed");
	await assert.rejects(deliver(root, config, ref, 1, false, transport));
	await assert.rejects(deliver(root, config, ref, 1, true, transport));
	assert.equal(calls, 1);
	assert.deepEqual(await readdir(dir), []);
});

it("keeps rejected messages editable and persists unknown outcomes without automatic retries", async (t) => {
	const { root, ref, config } = await fixture(t);
	const { dir, id } = ref;
	for (const submit of [
		async () => {
			throw new MailError("SMTP auth failed.");
		},
		async () => "rejected" as const,
	]) {
		assert.equal((await deliver(root, config, ref, 1, false, { submit, push: never })).outcome, "rejected");
		assert.deepEqual(await drafts.load(dir, id), { draft, revision: 1 });
	}
	await drafts.save(dir, id, 1, draft);
	let count = 0;
	const transport = {
		submit: async () => {
			count++;
			return "unknown" as const;
		},
		push: never,
	};
	assert.equal((await deliver(root, config, ref, 2, false, transport)).outcome, "unknown");
	assert.equal((await drafts.load(dir, id)).submission, "unknown");
	for (const retry of [true, false])
		assert.equal((await deliver(root, config, ref, 2, retry, transport)).outcome, "unknown");
	assert.equal(count, 1);
	await assert.rejects(drafts.save(dir, id, 2, draft));
	await drafts.discard(dir, id, 2);
});

// A local UID is not proof of upload. mbsync records the remote/local UID pair separately.
async function maildir(root: string, folder: string) {
	await prepare(root);
	await createFolder(root, folder);
	const path = join(root, "Maildir", folder);
	await writeFile(join(path, ".uidvalidity"), "1\n");
	await writeFile(join(path, ".mbsyncstate"), "NearUidValidity 1\n17 3 D\n");
	return path;
}

it("a matching Maildir name alone must not authorize deleting a different IMAP draft", async (t) => {
	const { root } = await fixture(t);
	const path = await maildir(root, "Drafts");
	const key = randomUUID();
	const name = `100.${key}.pidraft,U=3:2,D`;
	await writeFile(join(path, "cur", name), "Message-ID: <other@example.org>\r\n\r\nAnother draft");
	await assert.rejects(retireSentDraft(root, "Drafts", key, never), /identity changed/);
	assert.deepEqual(await readdir(join(path, "cur")), [name]);
});

it("a failed Sent upload can retry filing but never SMTP", async (t) => {
	const { root, ref, config } = await fixture(t);
	config.sending = { ...settings, sentFolder: "Sent" };
	const sent = await maildir(root, "Sent");
	let submitted = 0,
		uploads = 0;
	const transport = {
		submit: async () => {
			submitted++;
			return "accepted" as const;
		},
		push: async () => {
			uploads++;
			throw new MailError("offline");
		},
	};
	for (const retry of [false, false, true])
		assert.equal((await deliver(root, config, ref, 1, retry, transport)).outcome, "accepted");
	assert.equal(submitted, 1);
	assert.equal(uploads, 2);
	assert.equal((await readdir(join(sent, "cur"))).length, 1);
});
