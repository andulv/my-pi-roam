import { randomUUID } from "node:crypto";
import { lstat, mkdir, readdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { bool, checkValue, int, obj, opt, type Static, str } from "@earendil-works/pi-roam/v1";
import { Draft, type DraftRow, type DraftState, type Submission } from "./contract.ts";
import { MailError } from "./process.ts";
import { guid } from "./validation.ts";

const maxBytes = 12 * 1024 * 1024;
const timestamp = int({ min: 0, max: Number.MAX_SAFE_INTEGER });
const Saved = obj({
	id: str(),
	revision: int({ min: 1, max: Number.MAX_SAFE_INTEGER }),
	created: timestamp,
	updated: timestamp,
	published: timestamp,
	agentCreated: opt(bool()),
	delivery: opt(obj({ key: str(), folder: str(), messageId: str(), accepted: bool() })),
	sync: opt(
		obj({
			folder: str(),
			// Independent, opaque Message-ID per immutable Maildir revision.
			key: opt(str()),
			uploading: opt(obj({ key: str(), revision: timestamp })),
			retire: opt(str()),
			discarded: opt(bool()),
			conflict: opt(bool()),
			paused: opt(bool()),
		}),
	),
	draft: Draft,
});
export type Saved = Static<typeof Saved>;

function filename(id: string) {
	if (!guid.test(id) || id !== id.toLowerCase()) throw new MailError("Invalid draft ID.");
	return `${id}.json`;
}

// Only a missing file means a new draft. A broken copy must never be overwritten or discarded.
async function read(path: string, id: string): Promise<Saved | undefined> {
	let content: Buffer;
	try {
		const info = await lstat(path);
		if (!info.isFile() || info.size > maxBytes) throw new MailError("Cannot read this local draft.");
		content = await readFile(path);
	} catch (e) {
		if ((e as NodeJS.ErrnoException).code === "ENOENT") return;
		throw e;
	}
	try {
		const saved: Saved & { shared?: boolean } = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(content));
		delete saved.shared; // Older files may carry a per-draft permission.
		if (!checkValue(Saved, saved) && saved.id === id) return saved;
	} catch {
		// Never expose the parser's excerpt of a private message.
	}
	throw new MailError("The saved draft is damaged or in an unsupported format.");
}

export function messageId(key: string) {
	return `${key}@draft.pi.invalid`;
}
// Without a live attempt, a prepared but unacknowledged submission is
// uncertain (e.g. a crash just after SMTP DATA). Never retry it on startup.
const active = new Set<string>();
export function submission(saved: Saved): Submission | undefined {
	const record = saved.delivery;
	return !record ? undefined : record.accepted ? "accepted" : active.has(record.key) ? "submitting" : "unknown";
}
function metadata(saved: Saved, folder?: string) {
	return {
		revision: saved.revision,
		...state(saved, folder),
		...(saved.delivery ? { submission: submission(saved) } : {}),
		...(saved.agentCreated ? { agentCreated: true } : {}),
	};
}
function state(saved: Saved, folder?: string): { state?: DraftState } {
	const sync = saved.sync;
	if (!sync) return {};
	if (sync.conflict) return { state: "conflict" };
	if (sync.folder !== folder || sync.paused) return { state: "paused" };
	return { state: saved.published === saved.revision && !sync.retire ? "synced" : "pending" };
}
export async function list(dir: string, folder?: string) {
	const drafts: DraftRow[] = [];
	let error = "";
	let names: string[];
	try {
		names = await readdir(dir);
	} catch (e) {
		if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
		return { drafts, error };
	}
	for (const name of names) {
		if (!name.endsWith(".json")) continue;
		const id = name.slice(0, -5);
		try {
			const saved = await read(join(dir, filename(id)), id);
			if (!saved || saved.sync?.discarded) continue; // Discarded since readdir.
			const {
				updated,
				draft: { subject, to },
			} = saved;
			const sync = saved.sync;
			const keys =
				sync && !sync.conflict && sync.folder === folder
					? [sync.key, sync.uploading?.key, sync.retire].filter((k): k is string => !!k)
					: [];
			drafts.push({
				id,
				updated,
				subject,
				to,
				...metadata(saved, folder),
				...(keys.length ? { messageIds: keys.map(messageId) } : {}),
			});
		} catch {
			error = "Some local drafts could not be read.";
		}
	}
	drafts.sort((a, b) => b.updated - a.updated);
	return { drafts, error };
}

export async function load(dir: string, id: string, folder?: string) {
	const saved = await read(join(dir, filename(id)), id);
	if (!saved || saved.sync?.discarded) throw new MailError("This draft is no longer available.");
	return { draft: saved.draft, ...metadata(saved, folder) };
}

// Only hold a draft during the short local read/modify/rename. mbsync never
// holds this lock. Acknowledgements always merge into the latest revision.
const writing = new Map<string, Promise<void>>();
async function change<T>(
	dir: string,
	id: string,
	revision: number | undefined,
	apply: (path: string, old?: Saved) => Promise<T>,
) {
	const path = join(dir, filename(id));
	const previous = writing.get(path);
	const { promise, resolve } = Promise.withResolvers<void>();
	writing.set(path, promise);
	try {
		await previous;
		const old = await read(path, id);
		if (revision !== undefined && ((old?.revision ?? 0) !== revision || old?.sync?.discarded))
			throw new MailError("This draft was changed or discarded elsewhere. Reopen it to see the latest copy.");
		return await apply(path, old);
	} finally {
		resolve();
		if (writing.get(path) === promise) writing.delete(path);
	}
}
async function write(path: string, saved: Saved) {
	if (checkValue(Saved, saved)) throw new MailError("Invalid draft.");
	const content = JSON.stringify(saved);
	if (Buffer.byteLength(content) > maxBytes) throw new MailError("This draft exceeds 12 MiB.");

	const tmp = `${path}.${randomUUID()}.tmp`;
	try {
		await writeFile(tmp, content, { mode: 0o600, flag: "wx", flush: true });
		await rename(tmp, path);
	} catch (e) {
		await unlink(tmp).catch(() => {});
		throw e;
	}
}
export function save(dir: string, id: string, revision: number, draft: Draft, folder?: string, byAgent = false) {
	return change(dir, id, revision, async (path, old) => {
		if (old?.delivery)
			throw new MailError("This draft has already been submitted. Check its status before continuing.");
		const updated = Date.now();
		const sync = old?.sync;
		const saved: Saved = {
			id,
			revision: revision + 1,
			created: old?.created ?? updated,
			updated,
			published: old?.published ?? 0,
			agentCreated: old ? old.agentCreated : byAgent || undefined,
			draft,
			sync: sync ? { ...sync, paused: sync.folder !== folder } : folder ? { folder } : undefined,
		};
		await mkdir(dir, { recursive: true, mode: 0o700 });
		await write(path, saved);
		return metadata(saved, folder);
	});
}
export function discard(dir: string, id: string, revision: number, folder?: string) {
	return change(dir, id, revision, async (path, old) => {
		if (!old) throw new MailError("This draft is no longer available.");
		if (old.delivery) {
			if (submission(old) !== "unknown") throw new MailError("Cannot discard while sending or filing.");
			await unlink(spool(dir, old.delivery.key)).catch((e) => {
				if (e.code !== "ENOENT") throw e;
			});
			delete old.delivery;
		}
		const sync = old.sync;
		if (
			sync &&
			!sync.conflict &&
			!sync.paused &&
			sync.folder === folder &&
			(sync.key || sync.uploading || sync.retire)
		) {
			// Keep only the handles needed to retire our exact copies on refresh.
			await write(path, {
				...old,
				sync: { ...sync, discarded: true },
				draft: { mode: "new", from: "", to: [], cc: [], bcc: [], subject: "" },
			});
		} else await unlink(path);
		return {};
	});
}
export type Ref = { dir: string; id: string };
async function* directories(root: string) {
	const base = join(root, "drafts");
	const entries = await readdir(base, { withFileTypes: true }).catch((e) => {
		if (e.code === "ENOENT") return [];
		throw e;
	});
	for (const entry of entries) if (entry.isDirectory()) yield join(base, entry.name);
}
export async function* refs(root: string) {
	for await (const dir of directories(root)) {
		for (const name of await readdir(dir))
			if (name.endsWith(".json") && guid.test(name.slice(0, -5))) yield { dir, id: name.slice(0, -5) };
	}
}
export function modify(
	{ dir, id }: Ref,
	fn: (saved: Saved) => "save" | "remove" | undefined | Promise<"save" | "remove" | undefined>,
) {
	return change(dir, id, undefined, async (path, old) => {
		if (!old) return;
		const result = await fn(old);
		if (result === "save") await write(path, old);
		if (result === "remove") await unlink(path);
	});
}

// New drafts go in one directory. Existing working copies stay in place;
// every directory under drafts belongs to the mailbox.
export const draftDir = (root: string) => join(root, "drafts", "agents");
export async function resolveDir(root: string, id: string) {
	const name = filename(id);
	let found: string | undefined;
	for await (const dir of directories(root)) {
		try {
			await lstat(join(dir, name));
		} catch (e) {
			if ((e as NodeJS.ErrnoException).code === "ENOENT") continue;
			throw e;
		}
		if (found) throw new MailError("Ambiguous draft ID.");
		found = dir;
	}
	return found ?? draftDir(root);
}
export async function forMailbox(root: string, folder?: string) {
	const drafts: DraftRow[] = [];
	let error = "";
	for await (const dir of directories(root)) {
		const rows = await list(dir, folder);
		drafts.push(...rows.drafts);
		error ||= rows.error;
	}
	return { drafts: drafts.sort((a, b) => b.updated - a.updated), error };
}
export async function forAgent(root: string, folder?: string) {
	const { drafts, error } = await forMailbox(root, folder);
	return { drafts: drafts.filter((row) => !row.submission), error };
}

export type Delivery = NonNullable<Saved["delivery"]>;
export const spool = (dir: string, key: string) => {
	if (!guid.test(key)) throw new MailError("Invalid submission reference.");
	return join(dir, `${key}.eml`);
};
// Persist the reviewed revision and a one-shot marker before any SMTP
// transaction. Normal edits and agent changes use this same file lock.
export function reserve({ dir, id }: Ref, revision: number, delivery: Delivery) {
	return change(dir, id, revision, async (path, old) => {
		if (!old || old.delivery) throw new MailError("This draft is no longer available for sending.");
		const sync = old.sync;
		if (sync?.uploading || sync?.retire || sync?.conflict || sync?.paused)
			throw new MailError("Resolve the draft sync issue before sending, or save as a new draft.");
		await write(path, { ...old, delivery });
		active.add(delivery.key);
	});
}
export const release = (key: string) => active.delete(key);
export function pending({ dir, id }: Ref, revision: number) {
	return change(dir, id, revision, async (_path, old) => {
		if (!old) throw new MailError("Draft no longer available.");
		return old;
	});
}
export function finish({ dir, id }: Ref, revision: number, key: string, result: "rejected" | "accepted" | "filed") {
	return change(dir, id, revision, async (path, old) => {
		if (!old?.delivery || old.delivery.key !== key) throw new MailError("Submission reference changed.");
		if (result === "filed") {
			if (!old.delivery.accepted) throw new MailError("No accepted message to file.");
			return unlink(path);
		}
		if (result === "accepted") old.delivery.accepted = true;
		else delete old.delivery;
		await write(path, old);
	});
}
