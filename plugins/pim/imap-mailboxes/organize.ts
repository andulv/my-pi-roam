import { randomUUID } from "node:crypto";
import { constants, copyFile, link, lstat, mkdir, unlink, utimes } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { execute, MailError, problem } from "./process.ts";

const subdirs = ["cur", "new", "tmp"];

// Check each level separately. Never follow a symlink, even to another Maildir.
async function directoryExists(path: string) {
	try {
		if (!(await lstat(path)).isDirectory()) throw new MailError("Not a safe mail folder.");
		return true;
	} catch (e) {
		if ((e as NodeJS.ErrnoException).code === "ENOENT") return false;
		throw e;
	}
}

function folderParts(folder: string) {
	const parts = folder.split("/");
	// Notmuch's new.ignore also skips directories matching the deleted-file pattern.
	if (
		!folder.isWellFormed() ||
		/[\\\p{Cc}]/u.test(folder) ||
		/^[a-z]:\//i.test(folder) ||
		parts.some(
			(p) =>
				!p.trim() ||
				p.startsWith(".") ||
				subdirs.includes(p) ||
				Buffer.byteLength(p) > 255 ||
				/:2,[a-zA-Z]*T[a-zA-Z]*$/.test(p),
		)
	)
		throw new MailError("Use a mailbox-relative folder name without hidden or reserved components.");
	if (/^inbox$/i.test(parts[0]) && parts[0] !== "Inbox") throw new MailError("Use Inbox as the local folder name.");
	return parts;
}
async function folderPath(root: string, folder: string, create = false) {
	const parts = folderParts(folder);
	let path = resolve(root, "Maildir");
	if (!(await directoryExists(root)) || !(await directoryExists(path)))
		throw new MailError("Mail storage is not ready.");
	for (const [i, part] of parts.entries()) {
		path = join(path, part);
		if (await directoryExists(path)) {
			if (create && i === parts.length - 1) throw new MailError("That folder already exists.");
			continue;
		}
		if (!create) throw new MailError("Choose an existing folder.");
		await mkdir(path, { mode: 0o700 });
		for (const name of subdirs) await mkdir(join(path, name), { mode: 0o700 });
	}
	if (!create) {
		for (const name of subdirs)
			if (!(await directoryExists(join(path, name)))) throw new MailError("Choose an existing Maildir folder.");
	}
	return path;
}

export async function createFolder(root: string, folder: string) {
	await folderPath(root, folder, true);
}

export async function requireFolder(root: string, folder: string) {
	await folderPath(root, folder);
}

async function sourceFile(root: string, folder: string, id: string) {
	// id: is literal (unlike mid:); double quotes escape quotes in Notmuch boolean terms.
	const files = await execute(root, "notmuch", [
		"search",
		"--format=json",
		"--output=files",
		"--",
		`id:"${id.replaceAll('"', '""')}"`,
	]);
	const paths = JSON.parse(files.toString()) as string[];
	const matches = paths.filter(
		(file) => dirname(file) === join(folder, "cur") || dirname(file) === join(folder, "new"),
	);
	if (!matches.length) throw new MailError("Message not found in the source folder.");
	if (matches.length > 1) throw new MailError("Multiple copies in the source folder. Cannot choose one to move.");
	return matches[0];
}

// Like rename within a Maildir, but fail rather than replacing an existing file.
async function publish(from: string, to: string) {
	await link(from, to);
	try {
		await unlink(from);
	} catch (e) {
		await unlink(to);
		throw e;
	}
}

async function moveFile(file: string, from: string, to: string) {
	const info = await lstat(file);
	const match = /^([^:]+)(?::2,([a-zA-Z]*))?$/.exec(basename(file));
	if (!info.isFile() || !match || match[1].startsWith(".")) throw new MailError("Not a regular Maildir message.");
	const [, name, flags = ""] = match;
	if (flags.includes("T")) throw new MailError("This message is already marked deleted.");
	const marked = join(from, "cur", `${name}:2,${[...flags, "T"].sort().join("")}`);
	const fresh = `${Math.floor(Date.now() / 1000)}.${randomUUID()}.pi`;
	const tmp = join(to, "tmp", fresh);
	const dest = join(to, "cur", `${fresh}:2,${flags}`);
	await copyFile(file, tmp, constants.COPYFILE_EXCL);
	try {
		await utimes(tmp, info.atimeMs / 1000, info.mtimeMs / 1000);
		await publish(tmp, dest);
	} catch (e) {
		await unlink(tmp);
		throw e;
	}
	try {
		await publish(file, marked);
	} catch (e) {
		await unlink(dest);
		throw e;
	}
}

export async function selection(root: string, from: string, to: string, messages: string[]) {
	if (!messages.length || messages.length > 100) throw new MailError("Select 1–100 messages.");
	if (messages.some((id) => !id.trim() || !id.isWellFormed() || /[\0\r\n]/.test(id)))
		throw new MailError("Invalid Message-ID.");
	if (from === to) throw new MailError("Choose a different destination folder.");
	const source = await folderPath(root, from);
	const dest = await folderPath(root, to);
	const failed: { id: string; error: string }[] = [];
	const files = new Map<string, string>();
	for (const id of new Set(messages)) {
		try {
			const file = await sourceFile(root, source, id);
			if (!(await lstat(file)).isFile()) throw new MailError("Not a regular Maildir message.");
			files.set(id, file);
		} catch (e) {
			failed.push({ id, error: problem(e) });
		}
	}
	return { source, dest, files, failed };
}

export async function moveMessages(root: string, from: string, to: string, messages: string[]) {
	const { source, dest, files, failed } = await selection(root, from, to, messages);
	let changed = 0;
	for (const [id, file] of files) {
		try {
			await moveFile(file, source, dest);
			changed++;
		} catch (e) {
			failed.push({ id, error: problem(e) });
		}
	}
	return { changed, failed };
}

// Resolve both sides without creating or replacing anything. In particular,
// a missing destination in the UI could still be a non-selectable directory.
export async function movePaths(root: string, from: string, to: string) {
	const source = await folderPath(root, from);
	const pieces = folderParts(to);
	const leaf = pieces.pop()!;
	const parent = pieces.length ? await folderPath(root, pieces.join("/")) : resolve(root, "Maildir");
	const target = join(parent, leaf);
	if (await directoryExists(target)) throw new MailError("The destination already exists.");
	return { source, target };
}
