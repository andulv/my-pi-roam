import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it, type TestContext } from "node:test";
import type { Draft } from "../contract.ts";
import { publishDrafts } from "../draft-sync.ts";
import * as drafts from "../drafts.ts";
import { execute, MailError } from "../process.ts";
import { checkSending, deliver } from "../submission.ts";
import { type Account, prepare, syncConfig } from "../sync.ts";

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
	const root = await mkdtemp(join(tmpdir(), "smtp-test-"));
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
const never = async (): Promise<never> => {
	throw new Error("unexpected transport call");
};
it("only submits the reviewed revision, refuses concurrent edits and double clicks, and never sends during filing retry", async (t) => {
	const { root, ref, config } = await fixture(t);
	const { dir, id } = ref;
	await drafts.share(dir, id, 1, true);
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
	await assert.rejects(drafts.sharedDraft(root, id), /not found/);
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
it("uploads one Sent copy and retires only the submitted draft; recovery never calls SMTP twice", async (t) => {
	const { root, ref, config } = await fixture(t);
	const { dir, id } = ref;
	config.sending = { ...settings, sentFolder: "Sent" };
	config.draftFolder = "Drafts";
	await prepare(root, true);
	for (const folder of ["Inbox", "Sent", "Drafts"])
		for (const sub of ["cur", "new", "tmp"]) await mkdir(join(root, "far", folder, sub), { recursive: true });
	const run = async (step?: "upload" | "retire" | "sent") => {
		const text = syncConfig(config, step).replace(
			/^[\s\S]*?MaildirStore local/,
			"MaildirStore remote\nPath ./far/\nInbox ./far/Inbox\nSubFolders Verbatim\n\nMaildirStore local",
		);
		await writeFile(join(root, ".mbsyncrc"), text);
		await execute(root, "mbsync", ["-q", "-c", ".mbsyncrc", step ? "publish" : "pull"]);
	};
	await run();
	await drafts.save(dir, id, 1, draft, "Drafts");
	await publishDrafts(root, config, run);
	await drafts.save(dir, randomUUID(), 0, { ...draft, subject: "Do not publish" }, "Drafts");
	let calls = 0;
	let fails = 2;
	const transport = {
		submit: async () => {
			calls++;
			return "accepted" as const;
		},
		push: async (step: "sent" | "retire") => {
			if (fails === 2) {
				fails--;
				throw new MailError("Sent sync failed");
			}
			await run(step);
			if (fails === 1) {
				fails--;
				throw new MailError("Lost sync response");
			}
		},
	};
	const send = (retry: boolean) => deliver(root, config, ref, 2, retry, transport);
	assert.equal((await send(false)).outcome, "accepted");
	assert.equal((await drafts.load(dir, id)).submission, "accepted");
	assert.equal((await send(false)).outcome, "accepted");
	assert.equal((await send(true)).outcome, "accepted");
	assert.deepEqual(await send(true), { outcome: "filed", error: "" });
	assert.equal(calls, 1);
	const far = join(root, "far", "Sent", "cur");
	const copies = await readdir(far);
	assert.equal(copies.length, 1);
	const content = await readFile(join(far, copies[0]), "utf8");
	assert.match(content, /Bcc: hidden@example.org/);
	assert.match(content, /Original/);
	assert.equal((await readdir(join(root, "far", "Drafts", "cur"))).filter((f) => !/:2,.*T/.test(f)).length, 0);
	assert.deepEqual(
		(await drafts.list(dir)).drafts.map((row) => row.subject),
		["Do not publish"],
	);
});
it("never promotes Inbox, Trash, Drafts or folder patterns to a Sent upload channel", async (t) => {
	const { root, config } = await fixture(t);
	config.draftFolder = "Drafts";
	config.organize = { trashFolder: "Deleted" };
	for (const sentFolder of ["Inbox", "Deleted", "Drafts", "*", 'x"\ny', "%", "../no"])
		await assert.rejects(checkSending(root, config, { ...settings, sentFolder }));
	config.sending = { ...settings, sentFolder: "Sent" };
	const channel = syncConfig(config, "sent");
	assert.match(channel, /Far ":remote:Sent"/);
	assert.match(channel, /PushNew PushOld/);
	assert.doesNotMatch(channel, /Patterns|Expunge|PushGone|PushFlags/);
});
