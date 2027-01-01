import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it, type TestContext } from "node:test";
import type { Draft } from "../contract.ts";
import { publishDrafts } from "../draft-sync.ts";
import { discard, list, load, save } from "../drafts.ts";
import { list as messages } from "../index.ts";
import { execute } from "../process.ts";
import { index, prepare, syncConfig } from "../sync.ts";

const folder = "Drafts";
const account = {
	user: "me@example.org",
	host: "imap.example.org",
	port: 993,
	token: "",
	minutes: 0,
	draftFolder: folder,
};
const draft: Draft = {
	mode: "new",
	from: account.user,
	subject: "Håper det går bra",
	body: "<p>First</p>",
	to: ["test@example.org"],
	cc: [],
	bcc: ["hidden@example.org"],
};

// Run the installed mbsync against two temporary Maildirs. Only the far
// store differs from production; no IMAP server or credentials required.
async function fixture(t: TestContext, organize = false) {
	const root = await mkdtemp(join(tmpdir(), "draft-sync-"));
	t.after(() => rm(root, { recursive: true, force: true }));
	const dir = join(root, "drafts", "owner");
	const id = randomUUID();
	const far = join(root, "far", folder, "cur");
	const config = { ...account, organize: organize ? { trashFolder: "Trash" } : undefined };
	await prepare(root, true);
	for (const folder of ["Inbox", "Drafts"])
		for (const sub of ["new", "tmp", "cur"]) await mkdir(join(root, "far", folder, sub), { recursive: true });
	const run = async (step?: "upload" | "retire") => {
		const text = syncConfig(config, step).replace(
			/^[\s\S]*?MaildirStore local/,
			`MaildirStore remote\nPath ./far/\nInbox ./far/Inbox\nSubFolders Verbatim\n\nMaildirStore local`,
		);
		await writeFile(join(root, ".mbsyncrc"), text);
		await execute(root, "mbsync", ["-q", "-c", ".mbsyncrc", step ? "publish" : "pull"]);
	};
	const active = async () =>
		Promise.all((await readdir(far)).filter((f) => !f.match(/:2,.*T/)).map((f) => readFile(join(far, f), "utf8")));
	const refresh = async (push = run) => {
		await run();
		await publishDrafts(root, config, push);
		await index(root);
	};
	await refresh();
	return { root, dir, id, far, active, refresh, run };
}

it("scopes publication to one existing folder without enabling ordinary uploads or expunge", () => {
	assert.doesNotMatch(syncConfig(account), /Push/);
	const cfg = syncConfig({ ...account, draftFolder: "Inbox/My Drafts" }, "upload");
	assert.match(cfg, /Far ":remote:INBOX\/My Drafts"/);
	assert.match(cfg, /Sync PushNew PushOld/);
	assert.doesNotMatch(cfg, /Patterns|Create |Expunge|PushGone|PushFlags/);
	assert.match(syncConfig(account, "retire"), /Sync PushFlags/);
	for (const draftFolder of ["", "Inbox", "*", 'Drafts"', "a\nChannel bad"])
		assert.throws(() => syncConfig({ ...account, draftFolder }, "upload"));
	assert.throws(() => syncConfig({ ...account, host: "imap.gmail.com" }, "upload"));
});
// Independent Maildir pairs; mbsync waits for directory timestamps between passes.
describe("draft publication", { concurrency: 2 }, () => {
	for (const organize of [false, true])
		it(`publishes a single visible revision via mbsync, including a failed replacement and discard (organizing ${organize})`, async (t) => {
			const { root, dir, id, far, active, refresh, run } = await fixture(t, organize);
			await writeFile(
				join(far, "100.1.original:2,DS"),
				"From: other@example.org\nMessage-ID: <external@example.org>\nSubject: External\n\nOriginal\n",
			);
			await save(dir, id, 0, draft);
			await refresh();
			assert.equal((await active()).length, 1);
			await save(dir, id, 1, draft, folder);
			assert.equal((await load(dir, id, folder)).state, "pending");
			await refresh();
			await refresh();
			assert.equal((await load(dir, id, folder)).state, "synced");
			assert.equal((await active()).length, 2);
			const local = await list(dir, folder);
			const args = { folder, threads: false, query: "", offset: 0 };
			assert.equal((await messages(root, args)).total, 2);
			for (const threads of [false, true])
				assert.equal((await messages(root, { ...args, threads }, local.drafts[0].messageIds)).total, 1);
			await save(dir, id, 2, { ...draft, subject: "Updated" }, folder);
			await assert.rejects(
				refresh(async () => {
					throw Error("disconnected");
				}),
				/disconnected/,
			);
			assert.equal((await active()).length, 2);
			assert.equal((await load(dir, id, folder)).state, "pending");
			await refresh(run);
			await refresh();
			const current = await active();
			assert.equal(current.length, 2);
			assert.ok(current.some((content) => content.includes("Subject: Updated")));
			assert.equal((await messages(root, args)).total, 2);
			assert.equal((await load(dir, id, folder)).state, "synced");
			await discard(dir, id, 3, folder);
			await refresh();
			await refresh();
			assert.equal((await list(dir, folder)).drafts.length, 0);
			assert.equal((await active()).length, 1);
			assert.match((await active())[0], /Original/);
		});
	it("saves during upload, acknowledges only that snapshot and never resurrects an externally removed draft", async (t) => {
		const { dir, id, far, active, run, refresh } = await fixture(t);
		await save(dir, id, 0, draft, folder);
		await refresh(async (step) => {
			await save(dir, id, 1, { ...draft, subject: "Latest" }, folder);
			await run(step);
		});
		assert.equal((await load(dir, id, folder)).state, "pending");
		await refresh();
		assert.equal((await load(dir, id, folder)).state, "synced");
		assert.equal((await active()).length, 1);
		assert.match((await active())[0], /Subject: Latest/);
		for (const name of await readdir(far)) await rm(join(far, name));
		await save(dir, id, 2, { ...draft, subject: "Mine" }, folder);
		await refresh();
		await refresh();
		assert.equal((await load(dir, id, folder)).state, "conflict");
		assert.equal((await load(dir, id)).draft?.subject, "Mine");
		assert.equal((await active()).length, 0);
	});

	it("does not lose a discard made during replacement retirement, or publish edits saved with sync off", async (t) => {
		const { dir, id, active, run, refresh } = await fixture(t);
		await save(dir, id, 0, draft, folder);
		await refresh();
		await save(dir, id, 1, { ...draft, subject: "Private" });
		await refresh();
		assert.equal((await load(dir, id, folder)).state, "paused");
		assert.doesNotMatch((await active())[0], /Subject: Private/);
		await save(dir, id, 2, { ...draft, subject: "Updated" }, folder);
		await refresh(async (step) => {
			if (step === "retire") await discard(dir, id, 3, folder);
			await run(step);
		});
		assert.equal((await list(dir, folder)).drafts.length, 0);
		await refresh();
		assert.equal((await active()).length, 0);
	});
});
