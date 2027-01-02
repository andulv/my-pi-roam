import { randomUUID } from "node:crypto";
import { link, lstat, readdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { messageId, modify, type Ref, refs } from "./drafts.ts";
import { draftMime } from "./mime.ts";
import { requireFolder } from "./organize.ts";
import { MailError } from "./process.ts";
import { type Account, draftBox } from "./sync.ts";

// mbsync appends ,U= to the Maildir name. This is a local UID, not
// proof of an upload. Require a completed pair in this mailbox's state.
export async function copies(path: string, sent = false) {
	const state = await readFile(join(path, ".mbsyncstate"), "utf8");
	const epoch = (await readFile(join(path, ".uidvalidity"), "utf8")).split("\n")[0];
	if (!epoch || !state.includes(`NearUidValidity ${epoch}\n`))
		throw new MailError(sent ? "Refresh Sent before retrying filing." : "Refresh Drafts before publishing.");
	const paired = new Set(Array.from(state.matchAll(/^[1-9]\d* ([1-9]\d*) /gm), (m) => m[1]));
	const files = new Map<string, { name: string; flags: string; paired: boolean }>();
	for (const name of await readdir(join(path, "cur"))) {
		const match = (
			sent
				? /^\d+\.([a-f0-9-]{36})\.pisent(?:,U=(\d+))?:2,([A-Za-z]*)$/
				: /^\d+\.([a-f0-9-]{36})\.pidraft(?:,U=(\d+))?:2,([A-Za-z]*)$/
		).exec(name);
		if (!match) continue;
		const [, key, uid, flags] = match;
		if (files.has(key))
			throw new MailError(
				sent
					? "Duplicate local Sent copy. Check Sent before retrying."
					: "Duplicate local draft. Check Drafts before retrying.",
			);
		files.set(key, { name, flags, paired: paired.has(uid) });
	}
	return files;
}
function current(file: { flags: string; paired: boolean } | undefined) {
	return file?.paired && file.flags.includes("D") && !file.flags.includes("T");
}

// A retirement may only affect the exact message this plugin staged. No
// subject matching, PushGone or expunge, even if the old file disappeared.
async function mark(path: string, key: string, files: Awaited<ReturnType<typeof copies>>) {
	const file = files.get(key);
	if (!file) return false;
	if (!file.paired || !file.flags.includes("D")) throw new MailError("Cannot identify the previous draft.");
	if (file.flags.includes("T")) return true;
	const src = join(path, "cur", file.name);
	if (
		!(await lstat(src)).isFile() ||
		!(await readFile(src, "utf8"))
			.split(/\r?\n\r?\n/, 1)[0]
			.split(/\r?\n/)
			.includes(`Message-ID: <${messageId(key)}>`)
	)
		throw new MailError("Draft identity changed.");
	const flags = [...file.flags, "T"].sort().join("");
	await rename(src, src.replace(/:2,[a-zA-Z]*$/, `:2,${flags}`));
	return true;
}

// Run only inside the ordinary sync job, after pulling external changes.
// Batch all pending revisions into one Drafts-only upload. Send T flags
// separately and only after mbsync confirms the replacement. No other
// folder gains write access; idle refreshes have no extra network calls.
export async function publishDrafts(
	root: string,
	account: Account,
	push: (step: "upload" | "retire") => Promise<void>,
) {
	const folder = account.draftFolder;
	if (!folder) return;
	draftBox(account);
	await requireFolder(root, folder);
	const path = join(root, "Maildir", folder);
	let files = await copies(path);
	let upload = false,
		failed = false;
	const pending: Ref[] = [];
	for await (const ref of refs(root)) {
		let stage: { tmp: string; dest: string } | undefined;
		try {
			await modify(ref, async (saved) => {
				if (saved.delivery) return;
				saved.sync ??= { folder };
				const sync = saved.sync;
				if (sync.folder !== folder || sync.paused) return;
				if (sync.retire) {
					pending.push(ref);
					return;
				}
				if (sync.conflict) return;
				if (sync.key && !sync.discarded && !current(files.get(sync.key))) {
					// A client replaced or removed the old revision. Never put it back.
					if (!sync.uploading) {
						sync.conflict = true;
						return "save" as const;
					}
				}
				if (sync.discarded || sync.uploading) {
					pending.push(ref);
					if (sync.uploading && !files.get(sync.uploading.key)?.paired) upload = true;
					return;
				}
				if (saved.published === saved.revision) return;
				const key = randomUUID();
				const name = `${Math.floor(Date.now() / 1000)}.${key}.pidraft`;
				const sender = account.email || account.user;
				if (!/^[^@\s]+@[^@\s]+$/.test(sender) || sender !== saved.draft.from)
					throw new MailError("Check the draft sender address.");
				const content = await draftMime(saved.draft, messageId(key));
				const tmp = join(path, "tmp", name);
				await writeFile(tmp, content, { mode: 0o600, flag: "wx", flush: true });
				stage = { tmp, dest: join(path, "cur", `${name}:2,DS`) };
				sync.uploading = { key, revision: saved.revision };
				return "save" as const;
			});
			if (stage) {
				await link(stage.tmp, stage.dest);
				await unlink(stage.tmp);
				pending.push(ref);
				upload = true;
			}
		} catch {
			failed = true;
		}
	}
	if (upload) {
		await push("upload");
		files = await copies(path);
	}
	let flags = false;
	const finish: Ref[] = [];
	for (const ref of pending) {
		try {
			await modify(ref, async (saved) => {
				const sync = saved.sync!;
				if (sync.uploading) {
					const { key, revision } = sync.uploading;
					const fresh = files.get(key);
					if (!fresh || fresh.flags.includes("T") || !fresh.flags.includes("D")) {
						delete sync.uploading;
						if (!sync.discarded) {
							sync.conflict = true;
							return "save" as const;
						}
					} else {
						if (!fresh.paired) throw new MailError("Draft upload not confirmed.");
						if (sync.key && !current(files.get(sync.key)) && !sync.discarded) {
							sync.retire = key;
							sync.conflict = true;
						} else {
							sync.retire = sync.key;
							sync.key = key;
							saved.published = revision;
						}
						delete sync.uploading;
					}
				}
				if (sync.retire || sync.discarded) finish.push(ref);
				return "save" as const;
			});
		} catch {
			failed = true;
		}
	}
	const done: { ref: Ref; discarded: boolean }[] = [];
	for (const ref of finish) {
		try {
			await modify(ref, async (saved) => {
				const sync = saved.sync!;
				if (sync.retire) flags = (await mark(path, sync.retire, files)) || flags;
				if (sync.discarded && sync.key) flags = (await mark(path, sync.key, files)) || flags;
				done.push({ ref, discarded: !!sync.discarded });
				return undefined;
			});
		} catch {
			failed = true;
		}
	}
	if (flags) await push("retire");
	// Discard may race a replacement. Only remove a tombstone when this
	// particular flag pass included the current revision as well.
	for (const { ref, discarded } of done)
		await modify(ref, (saved) => {
			const sync = saved.sync!;
			if (discarded) return "remove";
			delete sync.retire;
			return "save" as const;
		});
	if (failed) throw new MailError("Some drafts could not be synchronized. Check the sender and Drafts, then refresh.");
}

// Retire only this linked draft after SMTP acceptance. No other pending
// draft is published ahead of its normal mailbox refresh.
export async function retireSentDraft(root: string, folder: string, key: string, push: () => Promise<void>) {
	await requireFolder(root, folder);
	const path = join(root, "Maildir", folder);
	const files = await copies(path);
	if (await mark(path, key, files)) await push();
}
