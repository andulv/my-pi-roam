import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Binding } from "catherder-google-auth/server";
import type { Change, Sending } from "./contract.ts";
import { execute, type ImapContext, MailError } from "./process.ts";
import { indexCounter } from "./progress.ts";
import { googleAppPassword } from "./validation.ts";
export type Account = {
	host: string;
	port: number;
	user: string;
	email?: string;
	minutes: number;
	token: string;
	organize?: { trashFolder: string };
	draftFolder?: string;
	agentDrafts?: boolean;
	sending?: Sending;
	microsoft?: { client: string; identity: string; smtp?: boolean };
	google?: { binding: Binding; identity: string; scopes: string[]; version: string };
};
export type History = {
	last: string;
	attempt: string;
	error: string;
	revision?: number;
	changes?: Change[];
	reconnect?: boolean;
	retryAfter?: number;
};
export async function load<T>(root: string, file: string, otherwise: T): Promise<T> {
	try {
		return JSON.parse(await readFile(join(root, file), "utf8"));
	} catch (e) {
		if ((e as NodeJS.ErrnoException).code === "ENOENT") return otherwise;
		throw e;
	}
}
export async function store(root: string, file: string, value: unknown) {
	const dest = join(root, file);
	await writeFile(`${dest}.tmp`, JSON.stringify(value), { mode: 0o600 });
	await rename(`${dest}.tmp`, dest);
}
export const GMAIL = "imap.gmail.com";
export function gmailHost(host: string) {
	return /^imap\.(gmail|googlemail)\.com\.*$/i.test(host);
}
export function isGmail(config: Pick<Account, "host" | "google">) {
	return !!config.google || gmailHost(config.host);
}
// A label can refer to the very same message as another folder. Never re-upload a copy and
// mark the source \Deleted on these stores. Use standard IMAP UID MOVE on the server instead.
export const serverMoves = (account: Pick<Account, "host" | "google">) => isGmail(account);
export function appPassword(password: string) {
	const normalized = googleAppPassword(password);
	if (!normalized) throw new MailError("Use a 16-letter Google app password, not your Google account password.");
	return normalized;
}
export function syncConfig(account: Omit<Account, "token">, drafts?: "upload" | "retire" | "sent") {
	let { host } = account;
	const { port, user, microsoft, google, organize } = account;
	const gmail = gmailHost(host);
	if (google || gmail) {
		if (microsoft || !gmail || port !== 993 || (google && host !== GMAIL))
			throw new MailError("Gmail requires imap.gmail.com over IMAPS on port 993.");
		if (!/^[^@\s]+@[^@\s]+$/.test(user)) throw new MailError("Enter your full Gmail address.");
		host = GMAIL;
	}
	if (microsoft && (host !== "outlook.office365.com" || port !== 993))
		throw new MailError("Microsoft Mail requires Outlook IMAPS.");
	if (
		!/^[a-zA-Z0-9][a-zA-Z0-9.-]*$/.test(host) ||
		!user ||
		/["\\]/.test(user) ||
		Array.from(user).some((c) => c.charCodeAt(0) < 32)
	)
		throw new MailError("Enter a valid IMAP hostname and username.");
	const sync = !organize
		? "Sync Pull\nCreate Near"
		: serverMoves(account)
			? "Sync Pull PushFlags\nCreate Both"
			: "Sync Pull PushNew PushOld PushFlags\nCreate Both\nCopyArrivalDate yes";
	// Password or access token is supplied once via an inherited pipe, not argv, a file, or an environment variable.
	// Keep ExpungeSolo local. Missing files never mean delete; only explicit T flags propagate.
	const stores = `IMAPAccount mail
Host ${host}
Port ${port}
User "${user}"
${microsoft || google ? "AuthMechs XOAUTH2\n" : gmail ? "AuthMechs PLAIN\n" : ""}PassCmd "cat <&3"
TLSType IMAPS
Timeout 60

IMAPStore remote
Account mail

MaildirStore local
Path ./Maildir/
Inbox ./Maildir/Inbox
SubFolders Verbatim

`;
	if (drafts) {
		const name = drafts === "sent" ? sentBox(account) : draftBox(account);
		return `${stores}Channel publish
Far ":remote:${name}"
Near ":local:${name}"
Sync ${drafts === "retire" ? "PushFlags" : "PushNew PushOld"}
Remove None
SyncState *
`;
	}
	return `${stores}Channel pull
Far :remote:
Near :local:
Patterns INBOX *
${sync}
Remove None
ExpungeSolo Near
SyncState *
`;
}
// One explicit existing mailbox, never a pattern, implicit Inbox or new folder.
export function draftBox(account: Omit<Account, "token">) {
	const name = account.draftFolder;
	if (
		!name ||
		isGmail(account) ||
		/^inbox$/i.test(name) ||
		name === account.organize?.trashFolder ||
		/["\\*%\p{Cc}]/u.test(name)
	)
		throw new MailError("Choose an existing Drafts folder, different from Inbox or Trash.");
	return name.replace(/^Inbox\//, "INBOX/");
}
export function sentBox(account: Omit<Account, "token">) {
	const name = account.sending?.sentFolder;
	if (
		!name ||
		/^inbox$/i.test(name) ||
		name === account.draftFolder ||
		name === account.organize?.trashFolder ||
		/["\\*%\p{Cc}]/u.test(name)
	)
		throw new MailError("Choose an existing Sent folder, different from Inbox, Drafts and Trash.");
	return name.replace(/^Inbox\//, "INBOX/");
}
export async function syncDraftFolder(
	root: string,
	account: Account,
	secret: Uint8Array,
	signal: AbortSignal,
	step: "upload" | "retire" | "sent",
) {
	await writeFile(join(root, ".draftsync"), syncConfig(account, step), { mode: 0o600 });
	await execute(root, "mbsync", ["-q", "-c", ".draftsync", "publish"], {
		secret,
		signal,
		imap: { provider: imapProvider(account), mode: account.minutes ? "automatic" : "manual" },
		timeout: 180000,
	});
}
export async function prepare(root: string, organizing = false) {
	await mkdir(join(root, "Maildir"), { recursive: true, mode: 0o700 });
	await writeFile(
		join(root, ".notmuch-config"),
		`[database]
path=.notmuch
mail_root=Maildir
[user]
name=Mail
primary_email=local@example.invalid
[new]
tags=unread${organizing ? "\nignore=/.*:2,[a-zA-Z]*T[a-zA-Z]*$/" : ""}
[maildir]
synchronize_flags=true
[search]
exclude_tags=
`,
		{ mode: 0o600 },
	);
}
export function imapProvider(account: Omit<Account, "token">): ImapContext["provider"] {
	if (account.google) return "gmail-oauth";
	if (isGmail(account)) return "gmail-password";
	return account.microsoft ? "microsoft" : "other";
}
// Authenticate and list folders only; never fetch mail or change either side during credential validation.
export async function checkLogin(
	root: string,
	account: Omit<Account, "token">,
	secret: Uint8Array,
	signal?: AbortSignal,
) {
	await execute(root, "mbsync", ["-q", "-l", "-c", ".mbsyncrc", "pull"], {
		secret,
		signal,
		imap: { provider: imapProvider(account), mode: "login" },
		timeout: 30000,
		stream: () => {},
	});
}
export async function synchronize(
	root: string,
	account: Account,
	secret: Uint8Array,
	signal: AbortSignal,
	counters?: (chunk: Buffer) => void,
) {
	await writeFile(join(root, ".mbsyncrc"), syncConfig(account), { mode: 0o600 });
	await execute(root, "mbsync", [...(counters ? [] : ["-q"]), "-c", ".mbsyncrc", "pull"], {
		...(counters && { terminal: true, stream: counters }),
		secret,
		signal,
		imap: { provider: imapProvider(account), mode: account.minutes ? "automatic" : "manual" },
		timeout: 3600000,
	});
}
export async function index(root: string, signal?: AbortSignal, report?: (done: number, total: number) => void) {
	await execute(root, "notmuch", ["new", "--no-hooks", report ? "--verbose" : "--quiet"], {
		signal,
		timeout: 1800000,
		...(report ? { stream: indexCounter(report) } : {}),
	});
}
