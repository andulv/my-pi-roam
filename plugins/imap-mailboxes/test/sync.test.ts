import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import { run } from "../index.ts";
import { createFolder, requireFolder } from "../organize.ts";
import { syncConfig } from "../sync.ts";

const account = { host: "mail.example.org", user: "me@example.org", port: 993, minutes: 0 };

it("syncs local edits by default without pushing disappearances or uploading ordinary Gmail messages", () => {
	const gmail = { ...account, host: "imap.gmail.com" };
	for (const provider of [account, gmail]) {
		const config = syncConfig(provider);
		assert.match(config, provider === gmail ? /^Sync Pull PushFlags$/m : /^Sync Pull PushNew PushOld PushFlags$/m);
		assert.match(config, /^Remove None\nExpungeSolo Near$/m);
		assert.doesNotMatch(config, /PushGone|^Expunge |ExpungeSolo (Both|Far)/m);
	}
	assert.throws(() => syncConfig({ ...account, host: "example.org\nSync Push" }));
});

it("publishes Drafts and Sent only to the named folder, never a pattern or another special folder", () => {
	const sending = { host: "smtp.example.org", port: 587, sentFolder: "Sent" };
	const config = { ...account, trashFolder: "Trash", draftFolder: "Inbox/Drafts", sending };
	for (const step of ["upload", "sent"] as const) {
		const channel = syncConfig(config, step);
		assert.ok(channel.includes(step === "upload" ? 'Far ":remote:INBOX/Drafts"' : 'Far ":remote:Sent"'));
		assert.match(channel, /^Sync PushNew PushOld$/m);
		assert.doesNotMatch(channel, /Patterns|Create |Expunge|PushGone|PushFlags/);
	}
	assert.match(syncConfig(config, "retire"), /^Sync PushFlags$/m);
	for (const name of ["Inbox", "Trash", "*", "%", 'bad"\nChannel', config.draftFolder])
		assert.throws(() => syncConfig({ ...config, sending: { ...sending, sentFolder: name } }, "sent"));
	for (const draftFolder of ["Inbox", "Trash", "*", "%", 'bad"\nChannel'])
		assert.throws(() => syncConfig({ ...config, draftFolder }, "upload"));
	const gmail = syncConfig({ ...config, host: "imap.gmail.com", draftFolder: "[Gmail]/Drafts" }, "upload");
	assert.ok(gmail.includes('Far ":remote:[Gmail]/Drafts"'));
	assert.doesNotMatch(gmail, /PushGone|Patterns|Expunge/);
});

it("rejects traversal, reserved Maildir components and symlinks before writing", async (t) => {
	const root = await mkdtemp(join(tmpdir(), "mail-"));
	t.after(() => rm(root, { recursive: true, force: true }));
	const mail = join(root, "Maildir");
	await mkdir(mail);
	await symlink(root, join(mail, "Escape"));
	for (const name of ["/etc", "X/../Y", "X/cur", ".mbsyncstate", "Escape/Bad"])
		await assert.rejects(createFolder(root, name));
	await createFolder(root, "Sent");
	await rm(join(mail, "Sent/tmp"), { recursive: true });
	await symlink(root, join(mail, "Sent/tmp"));
	await assert.rejects(requireFolder(root, "Sent"));
});

it("read-only Notmuch cannot override configuration, decrypt or expose filenames", async () => {
	for (const flag of ["--config=/tmp/a", "--output=files", "--input=/tmp/a"])
		await assert.rejects(run("/unused", "search", [flag]), /Unsupported option/);
	await assert.rejects(run("/unused", "show", ["--decrypt=stash"]), /Unsupported option/);
});
