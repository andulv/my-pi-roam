import assert from "node:assert/strict";
import { mkdir, mkdtemp, readdir, readFile, rm, stat, symlink, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it, type TestContext } from "node:test";
import { folders, markRead } from "../index.ts";
import { createFolder, moveMessages, requireFolder } from "../organize.ts";
import { MailError } from "../process.ts";
import { index, prepare } from "../sync.ts";

async function mailbox(t: TestContext) {
	const root = await mkdtemp(join(tmpdir(), "roam-organize-"));
	t.after(() => rm(root, { recursive: true, force: true }));
	await prepare(root, true);
	await createFolder(root, "Inbox");
	return { root, dir: join(root, "Maildir") };
}

function message(id: string) {
	return `From: A <a@example.org>\nSubject: Test\nMessage-ID: <${id}>\n\nHello!\n`;
}

it("creates each missing Maildir level and uses the local Inbox spelling", async (t) => {
	const { root } = await mailbox(t);
	await createFolder(root, "Inbox/Årsrapport 2026");
	await createFolder(root, "Accounting/2026");
	await createFolder(root, "Accounting/2025");
	await index(root);
	const names = ["Inbox", "Accounting", "Accounting/2025", "Accounting/2026", "Inbox/Årsrapport 2026"];
	assert.deepEqual(
		(await folders(root)).map((f) => f.name),
		names,
	);
	for (const name of names) await requireFolder(root, name);
	await assert.rejects(createFolder(root, "Accounting/2026"), /already exists/);
});

it("rejects traversal, reserved names, symlinks and incomplete mail folders", async (t) => {
	const { root, dir } = await mailbox(t);
	for (const name of [
		"",
		" ",
		"/etc",
		"C:/X",
		"..",
		"X:2,ST/Y",
		"X/../Y",
		"X/.",
		"X//Y",
		"X/",
		"X/.mbsyncstate",
		"X\\Y",
		"X\0Y",
		"X\nY",
		"X/cur",
		"Inbox/tmp/X",
		"new/X",
		"INBOX",
		"inbox/X",
	]) {
		await assert.rejects(createFolder(root, name), MailError);
		await assert.rejects(requireFolder(root, name), MailError);
	}
	assert.deepEqual(await readdir(dir), ["Inbox"]);
	await symlink(root, join(dir, "Escape"));
	await assert.rejects(createFolder(root, "Escape/Bad"), MailError);
	await assert.rejects(requireFolder(root, "Escape/Maildir/Inbox"), MailError);
	await mkdir(join(dir, "Incomplete"));
	await assert.rejects(requireFolder(root, "Incomplete"), MailError);
	await createFolder(root, "Trash");
	await rm(join(dir, "Trash/tmp"), { recursive: true });
	await symlink(root, join(dir, "Trash/tmp"));
	await assert.rejects(moveMessages(root, "Inbox", "Trash", ["id"]), MailError);
});

it("publishes a fresh copy without the UID, preserves flags and arrival time, and reindexes only the destination", async (t) => {
	const { root, dir } = await mailbox(t);
	const id = '"quoted.local"@example.org';
	const cur = join(dir, "Inbox/cur");
	const source = join(cur, "m,U=17:2,FRSa");
	const date = new Date("2024-02-01T10:00:01Z");
	await createFolder(root, "Archive");
	await writeFile(source, message(id));
	await utimes(source, date, date);
	await index(root);
	assert.deepEqual((await folders(root))[0], { name: "Inbox", total: 1, unread: 0 });
	assert.deepEqual(await moveMessages(root, "Inbox", "Archive", [id]), { changed: 1, failed: [] });
	assert.deepEqual(await readdir(cur), ["m,U=17:2,FRSTa"]);
	assert.deepEqual(await readdir(join(dir, "Archive/tmp")), []);
	const files = await readdir(join(dir, "Archive/cur"));
	assert.equal(files.length, 1);
	assert.match(files[0], /^[^,:]+:2,FRSa$/);
	const dest = join(dir, "Archive/cur", files[0]);
	assert.equal(await readFile(dest, "utf8"), message(id));
	assert.equal((await stat(dest)).mtimeMs, date.getTime());
	await index(root);
	assert.deepEqual(await folders(root), [
		{ name: "Inbox", total: 0, unread: 0 },
		{ name: "Archive", total: 1, unread: 0 },
	]);
});

it("moves one unread source copy, not its sibling, and reports ambiguous or missing IDs in the same batch", async (t) => {
	const { root, dir } = await mailbox(t);
	await createFolder(root, "Trash");
	await createFolder(root, "Inbox/Sub");
	const id = "/a+b@example.org";
	const duplicate = "duplicate@example.org";
	await writeFile(join(dir, "Inbox/new/m,U=3"), message(id));
	await writeFile(join(dir, "Inbox/Sub/new/m"), message(id));
	await writeFile(join(dir, "Inbox/cur/dup:2,"), message(duplicate));
	await writeFile(join(dir, "Inbox/new/dup2"), message(duplicate));
	await index(root);
	const { changed, failed } = await moveMessages(root, "Inbox", "Trash", [duplicate, id, "missing@example.org"]);
	assert.equal(changed, 1);
	assert.deepEqual(
		failed.map((f) => f.id),
		[duplicate, "missing@example.org"],
	);
	assert.match(failed[0].error, /multiple copies/i);
	assert.match(failed[1].error, /not found/i);
	assert.deepEqual(await readdir(join(dir, "Inbox/new")), ["dup2"]);
	assert.deepEqual(await readdir(join(dir, "Inbox/cur")), ["dup:2,", "m,U=3:2,T"]);
	assert.deepEqual(await readdir(join(dir, "Inbox/Sub/new")), ["m"]);
	await index(root);
	assert.deepEqual(
		(await folders(root)).find((f) => f.name === "Trash"),
		{ name: "Trash", total: 1, unread: 1 },
	);
});

it("accepts only bounded batches and literal IDs, not Notmuch expressions", async (t) => {
	const { root, dir } = await mailbox(t);
	const id = "one@example.org";
	await createFolder(root, "Trash");
	await writeFile(join(dir, "Inbox/new/m"), message(id));
	await index(root);
	for (const ids of [[], Array(101).fill(id), [""], [id, "a\0b"], ["a\nb"]])
		await assert.rejects(moveMessages(root, "Inbox", "Trash", ids), MailError);
	await assert.rejects(moveMessages(root, "Inbox", "Inbox", [id]), MailError);
	await assert.rejects(moveMessages(root, "Inbox", "Missing", [id]), MailError);
	const expressions = ["*", "/.*/", `x" or id:"${id}`, `id:${id}`];
	const result = await moveMessages(root, "Inbox", "Trash", expressions);
	assert.equal(result.changed, 0);
	assert.deepEqual(
		result.failed.map((f) => f.id),
		expressions,
	);
	assert.deepEqual(await readdir(join(dir, "Inbox/new")), ["m"]);
});

it("does not follow a replaced message symlink or overwrite an existing T file", async (t) => {
	const { root, dir } = await mailbox(t);
	await createFolder(root, "Trash");
	const symlinked = join(dir, "Inbox/new/a");
	const original = join(dir, "Inbox/cur/b:2,S");
	const collision = join(dir, "Inbox/cur/b:2,ST");
	await writeFile(symlinked, message("a@example.org"));
	await writeFile(original, message("b@example.org"));
	await writeFile(collision, "existing");
	await index(root);
	await rm(symlinked);
	await symlink(original, symlinked);
	const result = await moveMessages(root, "Inbox", "Trash", ["a@example.org", "b@example.org"]);
	assert.equal(result.changed, 0);
	assert.equal(result.failed.length, 2);
	assert.ok(!JSON.stringify(result).includes(root));
	assert.equal(await readFile(collision, "utf8"), "existing");
	assert.equal(await readFile(original, "utf8"), message("b@example.org"));
	for (const sub of ["cur", "tmp"]) assert.deepEqual(await readdir(join(dir, "Trash", sub)), []);
});

it("marks literal IDs read across indexed copies, keeps UIDs and leaves unrelated flags alone", async (t) => {
	const { dir, root } = await mailbox(t);
	await createFolder(root, "Work");
	for (const folder of ["Work", "Inbox"])
		await writeFile(join(dir, folder, "cur/first,U=12:2,F"), message("first@example.org"));
	await writeFile(join(dir, "Inbox/new/second"), message("other@example.org"));
	await index(root);
	assert.equal(await markRead(root, ['foo" or tag:unread or id:"bar']), 0);
	assert.equal(await markRead(root, ["first@example.org", "first@example.org"]), 1);
	for (const folder of ["Work", "Inbox"])
		assert.deepEqual(await readdir(join(dir, folder, "cur")), ["first,U=12:2,FS"]);
	assert.equal(await markRead(root, ["first@example.org"]), 0);
	assert.deepEqual(
		(await folders(root)).map((f) => f.unread),
		[1, 0],
	);
});
