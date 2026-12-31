import { readFile, rename, rm } from "node:fs/promises";
import { join } from "node:path";
import { ImapFlow, type ListResponse } from "imapflow";
import { destination, inside, moveProblem } from "./folder-rules.ts";
import { folderNames } from "./index.ts";
import { movePaths } from "./organize.ts";
import { MailError } from "./process.ts";
import { type Account, isGmail, load, store } from "./sync.ts";

// mbsync cannot rename a folder. Renaming only the local copy would upload
// a second folder and lose the correspondence with the original messages.
type Intent = { from: string; to: string };
const journal = "folder-operation.json";
export const interruptedMove = (root: string) => load<Intent | null>(root, journal, null);
const uncertain = "Folder move interrupted. Refresh to reconcile with the server before making more changes.";
const mismatch = "Folder hierarchy or identity changed. Refresh before moving folders.";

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

export async function changeFolder(
	root: string,
	config: Account,
	secret: Uint8Array,
	signal: AbortSignal,
	request?: { from: string; parent: string },
) {
	if (isGmail(config)) throw new MailError("Gmail sync is download-only.");
	if (!config.organize) throw new MailError("Organizing is off for this mailbox.");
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
	const invalid = moveProblem(from, parent, config.organize.trashFolder, names);
	if (invalid || to !== destination(from, parent)) throw new MailError(invalid || "Invalid destination.");
	const { source, target } = await movePaths(root, from, to);
	const state = await readFile(join(source, ".mbsyncstate"), "utf8").catch(() => "");
	const validity = /^FarUidValidity (\d+)$/m.exec(state)?.[1];
	if (!validity) throw new MailError("Sync this folder before moving it.");
	const tree = names.filter((n) => inside(n, from));
	const password = new TextDecoder().decode(secret);
	const client = new ImapFlow({
		host: config.host,
		port: config.port,
		secure: true,
		tls: { rejectUnauthorized: true },
		auth: { user: config.user, ...(config.microsoft ? { accessToken: password } : { pass: password }) },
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
			const error = moveProblem(from, parent, config.organize.trashFolder, [...entries.keys()]);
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
	} catch (e) {
		if (e instanceof MailError) throw e;
		// Do not expose library exceptions (raw responses, paths or login data).
		throw new MailError(
			(await interruptedMove(root))
				? uncertain
				: "Could not access the IMAP folders. Check the connection and refresh.",
		);
	} finally {
		signal.removeEventListener("abort", close);
		client.close();
	}
}
