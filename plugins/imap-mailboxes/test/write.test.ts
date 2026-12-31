import assert from "node:assert/strict";
import { cp, mkdtemp, readFile, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import { setTimeout as pause } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as ctx, until, Workspace } from "@earendil-works/pi-roam/v1";
import { owner, testServer, thingsStore, within } from "@earendil-works/pi-roam/v1/testing";
import { Mailbox } from "../contract.ts";
import { syncConfig } from "../sync.ts";

const account = { host: "mail.example.invalid", user: "test", port: 993, minutes: 0 };
it("only opt-in accounts push changes, never missing files, missing folders or expunges", () => {
	const read = syncConfig(account);
	const write = syncConfig({ ...account, organize: { trashFolder: "Trash" } });
	assert.match(read, /^Sync Pull\nCreate Near$/m);
	assert.match(write, /^Sync Pull PushNew PushOld PushFlags\nCreate Both\nCopyArrivalDate yes$/m);
	for (const config of [read, write]) {
		assert.match(config, /^Remove None\nExpungeSolo Near$/m);
		assert.doesNotMatch(config, /PushGone|^Expunge |^ExpungeSolo (Both|Far)|^Sync Full/m);
	}
});

// Actual Mailbox methods, account settings, vault and Notmuch. No network: replace only the sync command.
it("organizes locally, persists pending changes across a rejected STORE and clears on clean refresh", async (t) => {
	const dir = await mkdtemp(join(tmpdir(), "mail-write-"));
	const old = process.env.ROAM_MAIL_MBSYNC;
	t.after(async () => {
		if (old) process.env.ROAM_MAIL_MBSYNC = old;
		else delete process.env.ROAM_MAIL_MBSYNC;
		await rm(dir, { recursive: true, force: true });
	});
	const src = fileURLToPath(new URL("..", import.meta.url));
	const plugin = join(dir, "plugin");
	await cp(src, plugin, { recursive: true, filter: (path) => !path.slice(src.length).startsWith("node_modules") });
	await symlink(join(src, "node_modules"), join(plugin, "node_modules"), "dir");
	process.env.ROAM_MAIL_MBSYNC = join(src, "test", "fixture-organize.sh");
	const server = await testServer({ plugins: [plugin] }, ctx);
	t.after(() => server.close(ctx));
	const workspace = (await thingsStore(server.host, ctx)).pi;
	const client = await server.client(await owner(server, ctx), ctx);
	const place = client.hold(Workspace, { workspace }, ctx);
	await until(place.state, () => !!place.makeThing, within("make", ctx));
	const { thing } = await place.makeThing!({ kind: Mailbox.name, name: "Mail", input: {} }, ctx);
	const ref = client.hold(Mailbox.contract, { workspace, thing }, ctx);
	await until(ref.state, () => !!ref.setOrganizing, within("mailbox", ctx));
	const wait = async () => {
		for (let i = 0; i < 150; i++) {
			const s = await ref.status!({}, ctx);
			if (!s.phase) return s;
			await pause(30);
		}
		throw new Error("Mailbox sync timeout");
	};
	assert.equal((await ref.configure!({ ...account, password: "test-access" }, ctx)).error, "");
	const initial = await wait();
	assert.equal(initial.error, "");
	assert.equal(initial.organizing, false);
	const create = () => ref.create_folder!({ folder: "Accounts/2026" }, ctx);
	assert.match((await create()).error, /off/);
	const mark = () => ref.mark_read!({ messages: ["mail@example.org"] }, ctx);
	const relocate = () => ref.move_folder!({ from: "Accounts", parent: "Trash" }, ctx);
	assert.match((await mark()).error, /off/);
	assert.match((await relocate()).error, /off/);
	assert.ok((await ref.setOrganizing!({ enabled: true, trashFolder: "missing" }, ctx)).error);
	assert.equal((await ref.setOrganizing!({ enabled: true, trashFolder: "Trash" }, ctx)).error, "");
	assert.equal((await ref.configure!({ ...account, password: "" }, ctx)).error, "");
	assert.deepEqual(await create(), { changed: 1, failed: [], pending: 1, error: "" });
	const batch = await ref.move!(
		{ from: "Inbox", to: "Accounts/2026", messages: ["mail@example.org", "unknown@example.org"] },
		ctx,
	);
	assert.equal(batch.error, "");
	assert.equal(batch.changed, 1);
	assert.equal(batch.pending, 2);
	assert.equal(batch.failed[0].id, "unknown@example.org");
	const trashed = await ref.trash!({ from: "Accounts/2026", messages: ["mail@example.org"] }, ctx);
	assert.deepEqual(trashed, { changed: 1, failed: [], pending: 3, error: "" });
	assert.deepEqual(
		(await ref.folders!({}, ctx)).folders.filter((f) => f.total),
		[{ name: "Trash", total: 1, unread: 1 }],
	);
	assert.match((await relocate()).error, /syncing/);
	assert.equal((await ref.openMail!({ id: "mail@example.org", thread: false }, ctx)).letters[0].unread, true);
	assert.deepEqual(await mark(), { changed: 1, pending: 4, error: "", failed: [] });
	assert.equal((await mark()).changed, 0);
	assert.equal((await ref.openMail!({ id: "mail@example.org", thread: false }, ctx)).letters[0].unread, false);
	assert.equal((await ref.folders!({}, ctx)).folders.find((f) => f.name === "Trash")?.unread, 0);
	const before = await wait();
	assert.equal(before.syncSoon, false);
	assert.equal(before.revision, 4);
	assert.equal(before.last, initial.last);
	assert.deepEqual(
		before.changes.map((c) => c.action),
		["create_folder", "move", "trash", "read"],
	);
	const off = () => ref.setOrganizing!({ enabled: false, trashFolder: "" }, ctx);
	assert.match((await off()).error, /pending/);
	assert.equal((await ref.refresh!({}, ctx)).error, "");
	const failure = await wait();
	assert.match(failure.error, /rejected part/);
	assert.doesNotMatch(failure.error, /private-details/);
	assert.equal(failure.last, initial.last);
	assert.deepEqual(failure.changes, before.changes);
	const root = join(server.dataDir, "server", "catherder.imap-mailboxes", thing);
	assert.deepEqual(JSON.parse(await readFile(join(root, "history.json"), "utf8")).changes, before.changes);
	assert.equal((await ref.refresh!({}, ctx)).error, "");
	const success = await wait();
	assert.equal(success.error, "");
	assert.deepEqual(success.changes, []);
	// A long automatic interval should not delay a fresh edit. Two quick edits share one sync.
	assert.equal((await ref.configure!({ ...account, minutes: 60, password: "" }, ctx)).error, "");
	for (const folder of ["Receipts", "Receipts/2026"])
		assert.equal((await ref.create_folder!({ folder }, ctx)).error, "");
	const queued = await wait();
	assert.equal(queued.syncSoon, true);
	assert.equal(queued.changes.length, 2);
	for (let i = 0; i < 100 && (await ref.status!({}, ctx)).syncSoon; i++) await pause(50);
	const synced = await wait();
	assert.equal(synced.error, "");
	assert.equal(synced.syncSoon, false);
	assert.deepEqual(synced.changes, []);
	assert.notEqual(synced.last, success.last);
	assert.equal((await off()).error, "");
	assert.equal((await wait()).organizing, false);
});
