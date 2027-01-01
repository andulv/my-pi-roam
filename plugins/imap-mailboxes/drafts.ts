import { randomUUID } from "node:crypto";
import { lstat, mkdir, readdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { bool, checkValue, int, obj, opt, type Static, str } from "@earendil-works/pi-roam/v1";
import { Draft, type DraftRow, type DraftState } from "./contract.ts";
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

function file(dir: string, id: string) {
	if (!guid.test(id) || id !== id.toLowerCase()) throw new MailError("Invalid draft ID.");
	return join(dir, `${id}.json`);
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
		const saved: Saved = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(content));
		if (!checkValue(Saved, saved) && saved.id === id) return saved;
	} catch {
		// Never expose the parser's excerpt of a private message.
	}
	throw new MailError("The saved draft is damaged or in an unsupported format.");
}

export function messageId(key: string) {
	return `${key}@draft.pi.invalid`;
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
			const saved = await read(file(dir, id), id);
			if (!saved || saved.sync?.discarded) continue; // Discarded since readdir.
			const {
				revision,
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
				revision,
				updated,
				subject,
				to,
				...state(saved, folder),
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
	const saved = await read(file(dir, id), id);
	if (!saved || saved.sync?.discarded) throw new MailError("This draft is no longer available.");
	return { draft: saved.draft, revision: saved.revision, ...state(saved, folder) };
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
	const path = file(dir, id);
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
export function save(dir: string, id: string, revision: number, draft: Draft, folder?: string) {
	return change(dir, id, revision, async (path, old) => {
		const updated = Date.now();
		const sync = old?.sync;
		// Enabling publication never picks up untouched private working copies.
		const saved: Saved = {
			id,
			revision: revision + 1,
			created: old?.created ?? updated,
			updated,
			published: old?.published ?? 0,
			draft,
			sync: sync ? { ...sync, paused: sync.folder !== folder } : folder ? { folder } : undefined,
		};
		await mkdir(dir, { recursive: true, mode: 0o700 });
		await write(path, saved);
		return { revision: saved.revision, ...state(saved, folder) };
	});
}
export function discard(dir: string, id: string, revision: number, folder?: string) {
	return change(dir, id, revision, async (path, old) => {
		if (!old) throw new MailError("This draft is no longer available.");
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
export async function* refs(root: string) {
	const base = join(root, "drafts");
	const users = await readdir(base, { withFileTypes: true }).catch((e) => {
		if (e.code === "ENOENT") return [];
		throw e;
	});
	for (const user of users) {
		if (!user.isDirectory() || !/^[a-zA-Z0-9_-]+$/.test(user.name)) continue;
		const dir = join(base, user.name);
		for (const name of await readdir(dir))
			if (name.endsWith(".json") && guid.test(name.slice(0, -5))) yield { dir, id: name.slice(0, -5) };
	}
}
export function modify(
	{ dir, id }: Ref,
	fn: (saved: Saved) => "save" | "remove" | undefined | Promise<"save" | "remove" | undefined>,
) {
	return change(dir, id, undefined, async (path, old) => {
		if (!old?.sync) return;
		const result = await fn(old);
		if (result === "save") await write(path, old);
		if (result === "remove") await unlink(path);
	});
}
