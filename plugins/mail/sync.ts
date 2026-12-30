import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { execute, MailError } from "./process.ts";
export type Account = {
	host: string;
	port: number;
	user: string;
	email?: string;
	minutes: number;
	token: string;
	microsoft?: { client: string; identity: string };
};
export type History = { last: string; attempt: string; error: string };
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
export function syncConfig({ host, port, user, microsoft }: Omit<Account, "token">) {
	if (microsoft && (host !== "outlook.office365.com" || port !== 993))
		throw new MailError("Microsoft Mail requires Outlook IMAPS.");
	if (
		!/^[a-zA-Z0-9][a-zA-Z0-9.-]*$/.test(host) ||
		!user ||
		/["\\]/.test(user) ||
		Array.from(user).some((c) => c.charCodeAt(0) < 32)
	)
		throw new MailError("Enter a valid IMAP hostname and username.");
	// Password or access token is supplied once via an inherited pipe, not argv, a file, or an environment variable.
	return `IMAPAccount mail
Host ${host}
Port ${port}
User "${user}"
${microsoft ? "AuthMechs XOAUTH2\n" : ""}PassCmd "cat <&3"
TLSType IMAPS
Timeout 60

IMAPStore remote
Account mail

MaildirStore local
Path ./Maildir/
Inbox ./Maildir/Inbox
SubFolders Verbatim

Channel pull
Far :remote:
Near :local:
Patterns INBOX *
Sync Pull
Create Near
Remove None
ExpungeSolo Near
SyncState *
`;
}
export async function prepare(root: string) {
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
tags=unread
[maildir]
synchronize_flags=true
[search]
exclude_tags=
`,
		{ mode: 0o600 },
	);
}
export async function pull(root: string, account: Account, secret: Uint8Array, signal: AbortSignal) {
	await writeFile(join(root, ".mbsyncrc"), syncConfig(account), { mode: 0o600 });
	await execute(root, "mbsync", ["-q", "-c", ".mbsyncrc", "pull"], {
		secret,
		signal,
		microsoft: !!account.microsoft,
		timeout: 3600000,
	});
}
export async function index(root: string, signal?: AbortSignal) {
	await execute(root, "notmuch", ["new", "--no-hooks", "--quiet"], { signal, timeout: 1800000 });
}
