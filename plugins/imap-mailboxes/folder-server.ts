import { readFile, rename, rm } from "node:fs/promises";
import { basename, join } from "node:path";
import { ImapFlow, type ListResponse } from "imapflow";
import { listedFolders } from "./folder-mapping.ts";
import { destination, inside, moveProblem } from "./folder-rules.ts";
import { folderNames } from "./index.ts";
import { movePaths, selection } from "./organize.ts";
import { MailError } from "./process.ts";
import { type Account, load, store } from "./sync.ts";

// mbsync cannot rename a folder. Renaming only the local copy would upload
// a second folder and lose the correspondence with the original messages.
type Intent = { from: string; to: string };
const journal = "folder-operation.json";
export const interruptedMove = (root: string) => load<Intent | null>(root, journal, null);
const uncertain = "Folder move interrupted. Refresh to reconcile with the server before making more changes.";
const mismatch = "Folder hierarchy or identity changed. Refresh before moving mail.";

async function hierarchy(client: ImapFlow) {
	const delimiter = client.namespace?.delimiter;
	const prefix = client.namespace?.prefix ?? "";
	if (!delimiter) throw new MailError("This IMAP account does not report a folder hierarchy.");
	const remote = (name: string) => {
		const parts = name.split("/");
		if (parts.some((part) => part.includes(delimiter)))
			throw new MailError("Folder contains the server’s path separator.");
		if (parts[0] === "Inbox") {
			parts[0] = "INBOX";
			return parts.join(delimiter);
		}
		return prefix + parts.join(delimiter);
	};
	const entries = new Map<string, ListResponse>();
	for (const f of await client.list()) {
		if (!f.listed || f.delimiter !== delimiter || f.flags.has("\\NonExistent")) continue;
		const relative = prefix && f.path.startsWith(prefix) ? f.path.slice(prefix.length) : f.path;
		const pieces = relative.split(delimiter);
		if (/^inbox$/i.test(pieces[0])) pieces[0] = "Inbox";
		const name = pieces.join("/");
		if (entries.has(name)) throw new MailError("Ambiguous IMAP hierarchy. Check the mailbox on the server.");
		entries.set(name, f);
	}
	return { entries, remote };
}

// One verified TLS connection per direct operation. Do not let ImapFlow select a password
// mechanism for OAuth tokens. Library errors can include raw login/server data; never expose them.
async function onServer<T>(
	config: Account,
	secret: Uint8Array,
	signal: AbortSignal,
	action: (client: ImapFlow) => Promise<T>,
) {
	const password = new TextDecoder().decode(secret);
	const client = new ImapFlow({
		host: config.host,
		port: config.port,
		secure: true,
		tls: { rejectUnauthorized: true },
		auth: {
			user: config.user,
			...(config.microsoft || config.google ? { accessToken: password } : { pass: password }),
		},
		logger: false,
		disableCompression: true,
		disableAutoIdle: true,
		connectionTimeout: 15000,
		greetingTimeout: 15000,
		socketTimeout: 30000,
	});
	const close = () => client.close();
	client.on("error", close);
	signal.throwIfAborted();
	signal.addEventListener("abort", close, { once: true });
	try {
		await client.connect();
		return await action(client);
	} finally {
		signal.removeEventListener("abort", close);
		client.close();
	}
}

export async function specialFolders(config: Account, secret: Uint8Array, signal: AbortSignal) {
	try {
		return await onServer(config, secret, signal, async (client) => listedFolders((await hierarchy(client)).entries));
	} catch {
		signal.throwIfAborted();
		throw new MailError("Could not list special IMAP folders.");
	}
}

export async function changeFolder(
	root: string,
	config: Account,
	secret: Uint8Array,
	signal: AbortSignal,
	request?: { from: string; parent: string },
) {
	const trash = config.trashFolder ?? "";
	const prior = await interruptedMove(root);
	if (request && prior) throw new MailError(uncertain);
	const intent = request ? { from: request.from, to: destination(request.from, request.parent) } : prior;
	if (!intent) return "";
	const { from, to } = intent;
	const names = await folderNames(root);
	const clear = () => rm(join(root, journal), { force: true });
	if (prior && !names.includes(from) && names.includes(to)) {
		// The atomic local rename finished before the interruption.
		await clear();
		return to;
	}
	const parent = to.includes("/") ? to.slice(0, to.lastIndexOf("/")) : "";
	const invalid = moveProblem(from, parent, trash, names);
	if (invalid || to !== destination(from, parent)) throw new MailError(invalid || "Invalid destination.");
	const { source, target } = await movePaths(root, from, to);
	const { validity } = await mirror(source, "Sync this folder before moving it.");
	const tree = names.filter((n) => inside(n, from));
	try {
		return await onServer(config, secret, signal, async (client) => {
			const { entries, remote } = await hierarchy(client);
			const sourceBox = entries.get(from),
				targetBox = entries.get(to);
			const matches = async (path: string) => {
				if (
					!tree.every((n) => {
						const name = path + n.slice(from.length);
						return entries.get(name)?.path === remote(name);
					})
				)
					return false;
				const status = await client.status(remote(path), { uidValidity: true });
				return status && String(status.uidValidity) === validity;
			};
			if (prior) {
				// Never resend RENAME when the reply may have been lost. Require a
				// complete, unambiguous listing matching the mirror's UIDVALIDITY.
				if (sourceBox && !targetBox && (await matches(from))) {
					await clear();
					return "";
				}
				if (sourceBox || !targetBox || !(await matches(to)))
					throw new MailError("Folder move is ambiguous. Check both paths on the server before refreshing again.");
			} else {
				const parentBox = entries.get(parent);
				if (!sourceBox || (parent && parentBox?.path !== remote(parent)) || !(await matches(from)))
					throw new MailError(mismatch);
				if ([...entries].some(([n, f]) => inside(n, from) && f.specialUse))
					throw new MailError("Cannot move a system folder or its parent.");
				if (parentBox?.flags.has("\\NoInferiors")) throw new MailError("This folder cannot have subfolders.");
				const error = moveProblem(from, parent, trash, [...entries.keys()]);
				if (error) throw new MailError(error);
				const targetPath = remote(to);
				signal.throwIfAborted();
				await store(root, journal, intent);
				try {
					if (!(await client.mailboxRename(sourceBox.path, targetPath))) throw new MailError(uncertain);
				} catch (e) {
					if (["NO", "BAD"].includes((e as { responseStatus?: string }).responseStatus ?? "")) {
						await clear();
						throw new MailError("The server refused the folder move. Check names and permissions.");
					}
					throw new MailError(uncertain);
				}
			}
			// Keep all nested contents and each folder's SyncState * together.
			await rename(source, target);
			await clear();
			return to;
		});
	} catch (e) {
		if (e instanceof MailError) throw e;
		// Do not expose library exceptions (raw responses, paths or login data).
		throw new MailError(
			(await interruptedMove(root))
				? uncertain
				: "Could not access the IMAP folders. Check the connection and refresh.",
		);
	}
}

const stale = "Refresh to synchronize both folders before moving messages.";
const unconfirmed = "Move not confirmed. Refresh and check both folders before trying again.";
async function mirror(path: string, missing = stale) {
	const state = await readFile(join(path, ".mbsyncstate"), "utf8").catch(() => "");
	const validity = /^FarUidValidity ([1-9]\d*)$/m.exec(state)?.[1];
	if (!validity) throw new MailError(missing);
	return { validity, state };
}

// The U= in a Maildir filename is a *local* UID. Look up the far UID in isync's pair table.
// Check both generations, and never guess if the file is new, missing or ambiguous.
async function remoteUids(source: string, state: string, files: Map<string, string>) {
	const epoch = (await readFile(join(source, ".uidvalidity"), "utf8").catch(() => "")).split("\n")[0];
	if (!epoch || epoch !== /^NearUidValidity (\d+)$/m.exec(state)?.[1]) throw new MailError(stale);
	const wanted = new Map<string, string>();
	for (const [id, file] of files) {
		const local = /,U=([1-9]\d*)(?:,|:|$)/.exec(basename(file))?.[1];
		if (!local || wanted.has(local)) throw new MailError(stale);
		wanted.set(local, id);
	}
	const pairs = new Map<number, string>();
	for (const [, far, near] of state.matchAll(/^([1-9]\d*) ([1-9]\d*) /gm)) {
		const id = wanted.get(near);
		if (!id) continue;
		const uid = Number(far);
		if (uid > 4294967295 || pairs.has(uid)) throw new MailError(stale);
		pairs.set(uid, id);
	}
	if (pairs.size !== files.size || new Set(pairs.values()).size !== files.size) throw new MailError(stale);
	return pairs;
}

export async function moveOnServer(
	root: string,
	config: Account,
	secret: Uint8Array,
	signal: AbortSignal,
	{ from, to, ids }: { from: string; to: string; ids: string[] },
	onSend: () => void,
) {
	const { source, dest, files, failed } = await selection(root, from, to, ids);
	if (!files.size) return { changed: 0, failed };
	const origin = await mirror(source),
		target = await mirror(dest);
	const pairs = await remoteUids(source, origin.state, files);
	let sent = false;
	try {
		return await onServer(config, secret, signal, async (client) => {
			// ImapFlow emulates MOVE via COPY, \\Deleted and EXPUNGE on older servers. Never allow this.
			if (!client.capabilities.has("MOVE")) throw new MailError("This server does not support native IMAP moves.");
			const { entries, remote } = await hierarchy(client);
			const originPath = remote(from),
				targetPath = remote(to);
			if (
				originPath === targetPath ||
				entries.get(from)?.path !== originPath ||
				entries.get(to)?.path !== targetPath
			)
				throw new MailError(mismatch);
			const targetBox = await client.status(targetPath, { uidValidity: true });
			if (!targetBox || String(targetBox.uidValidity) !== target.validity) throw new MailError(mismatch);
			const box = await client.mailboxOpen(originPath);
			if (box.readOnly || String(box.uidValidity) !== origin.validity) throw new MailError(mismatch);
			const found = await client.fetchAll([...pairs.keys()], { uid: true, envelope: true }, { uid: true });
			const verified = new Set<number>();
			for (const item of found) {
				const id = pairs.get(item.uid);
				const header = item.envelope?.messageId;
				if (id && (header === `<${id}>` || header === id)) verified.add(item.uid);
			}
			for (const [uid, id] of pairs)
				if (!verified.has(uid))
					failed.push({ id, error: "Message identity changed or unavailable. Refresh before moving it." });
			if (!verified.size) return { changed: 0, failed };
			signal.throwIfAborted();
			if (!client.capabilities.has("MOVE")) throw new MailError(stale);
			onSend();
			sent = true;
			const result = await client.messageMove([...verified], targetPath, { uid: true });
			if (!result || !result.uidMap || String(result.uidValidity) !== target.validity)
				throw new MailError(unconfirmed);
			let changed = 0;
			for (const uid of verified) {
				if (result.uidMap.has(uid)) changed++;
				else failed.push({ id: pairs.get(uid)!, error: unconfirmed });
			}
			return { changed, failed };
		});
	} catch (e) {
		if (e instanceof MailError) throw e;
		throw new MailError(
			sent ? unconfirmed : "Could not verify the messages on the server. Check the connection and refresh.",
		);
	}
}
