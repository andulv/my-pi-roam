import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";

export class MailError extends Error {}
export function problem(e: unknown) {
	return e instanceof MailError
		? e.message
		: "Mail operation failed. Check server storage and the installed mail tools.";
}
// Never show raw server responses, local paths or credentials.
export function imapFailure(stderr: string, microsoft: boolean, google = false) {
	if (/uidvalidity/i.test(stderr))
		return "Folder UID validity changed. Local sync state retained; investigate before retrying.";
	if (/certificate|TLS handshake|SSL_connect|TLS negotiation/i.test(stderr))
		return "TLS verification or negotiation failed. Check the server name, IMAPS port and system clock.";
	if (/getaddrinfo|name or service not known|resolve|temporary failure in name/i.test(stderr))
		return "Could not find the IMAP server. Check the hostname and DNS on Pi, then refresh.";
	if (
		/timed out|timeout|connection refused|network is unreachable|socket error|connection reset|unexpected eof/i.test(
			stderr,
		)
	)
		return "The IMAP connection failed or was interrupted. Check network access from Pi, then refresh to resume.";
	if (google && /mechanism|sasl plugin/i.test(stderr))
		return "Gmail requires XOAUTH2. Ask your site admin to check the SASL modules on Pi.";
	if (google && /authenticat|login failed|credentials|password|login denied/i.test(stderr))
		return "Google sign-in succeeded, but Gmail refused IMAP. Check IMAP access and reconnect in Settings.";
	if (microsoft && /mechanism|sasl plugin/i.test(stderr))
		return "IMAP could not use XOAUTH2. Check libsasl2-modules-kdexoauth2 on Pi and that IMAP is enabled in Outlook. Refresh after fixing it.";
	if (/authenticat|login failed|credentials|password|login denied/i.test(stderr))
		return microsoft
			? "Microsoft sign-in succeeded, but Outlook refused IMAP. Check that IMAP is enabled for this account and allowed by your organization. Then reconnect in Settings."
			: "IMAP authentication failed. Check the username and password or app password in Settings.";
	if (/refuses to store/i.test(stderr))
		return "The mail server refused an upload. Check quota and folder permissions, then refresh. Some changes may already have synced.";
	if (/returned an error/i.test(stderr))
		return "The mail server rejected part of the sync. Some changes may already have synced. Refresh to retry.";
	if (/permission denied|read-only file system/i.test(stderr))
		return "Pi cannot write to the local mailbox. Check storage permissions, then refresh.";
	if (/certificate|TLS|SSL/i.test(stderr))
		return "TLS verification or negotiation failed. Check the hostname and IMAPS port.";
	return "IMAP sync failed. Check connectivity, server settings and local storage.";
}
export type Options = {
	microsoft?: boolean;
	google?: boolean;
	stream?: (chunk: Buffer) => void;
	terminal?: boolean;
	input?: string;
	secret?: Uint8Array;
	signal?: AbortSignal;
	limit?: number;
	timeout?: number;
};
export function execute(root: string, tool: "notmuch" | "mbsync", args: string[], options: Options = {}) {
	const sync = tool === "mbsync";
	const exe = process.env[`ROAM_MAIL_${tool.toUpperCase()}`] || tool;
	const env: NodeJS.ProcessEnv = {
		PATH: process.env.PATH,
		HOME: root,
		LANG: "C.UTF-8",
		NOTMUCH_CONFIG: join(root, ".notmuch-config"),
		MANPAGER: "cat",
		MANWIDTH: "120",
		PAGER: "cat",
	};
	// mbsync only prints live counters to a terminal. util-linux script discards the
	// transcript and returns the real exit status. Keep credentials on fd 3 and
	// diagnostics on a separate pipe (fd 4), never mixed with the counters.
	const tty =
		sync &&
		options.terminal &&
		process.platform === "linux" &&
		existsSync("/usr/bin/script") &&
		existsSync("/dev/ptmx");
	if (tty) {
		env.SHELL = "/bin/sh";
		env.COLUMNS = "200";
		// No executable path or argument is interpolated into shell source.
		const command = [exe, ...args]
			.map((arg, i) => {
				env[`COMMAND_${i}`] = arg;
				return `"$COMMAND_${i}"`;
			})
			.join(" ");
		args = ["-qefc", `exec ${command} 2>&4`, "/dev/null"];
	}
	return new Promise<Buffer>((resolve, reject) => {
		const proc = spawn(tty ? "/usr/bin/script" : exe, args, {
			cwd: root,
			env,
			stdio: ["pipe", "pipe", "pipe", options.secret ? "pipe" : "ignore", tty ? "pipe" : "ignore"],
			signal: options.signal,
			timeout: options.timeout ?? 30000,
			killSignal: "SIGKILL",
		});
		let size = 0,
			stderr = "",
			tooLarge = false;
		const chunks: Buffer[] = [];
		proc.stdout!.on("data", (chunk: Buffer) => {
			if (options.stream) {
				options.stream(chunk);
				return;
			}
			size += chunk.length;
			if (size > (options.limit ?? 1048576)) {
				tooLarge = true;
				proc.kill("SIGKILL");
			} else chunks.push(chunk);
		});
		const diagnostic = (chunk: Buffer) => {
			if (stderr.length < 4096) stderr += chunk.toString();
		};
		proc.stderr!.on("data", diagnostic);
		if (tty) proc.stdio[4]!.on("data", diagnostic);
		proc.on("error", (e) =>
			reject(
				new MailError(
					(e as NodeJS.ErrnoException).code === "ENOENT"
						? `Install ${sync ? "isync (mbsync)" : tool} in the server container.`
						: `${tool} could not run or was stopped.`,
				),
			),
		);
		proc.on("close", (code) => {
			if (tooLarge)
				return reject(
					new MailError("Output exceeds the size limit. Narrow the query, use --body=false or lower --limit."),
				);
			if (code === null)
				return reject(
					new MailError(
						sync
							? options.timeout === 30000
								? "The IMAP login check timed out or was stopped. Check the server and port, then try again."
								: "The sync exceeded the one-hour limit or was stopped. Refresh to resume using the local copy."
							: args[0] === "new"
								? "Indexing exceeded 30 minutes or was stopped. Refresh to retry without deleting downloaded mail."
								: `${tool} timed out or was stopped.`,
					),
				);
			// A refused UID STORE can leave mbsync 1.5.1 with exit code 0.
			if (code !== 0 || (sync && /returned an error|refuses to store/i.test(stderr))) {
				// Do not return command logs (connection details, addresses, paths) to the client.
				if (/no space left|disk quota exceeded/i.test(stderr))
					return reject(
						new MailError(
							"Not enough storage. Check free space and quotas on Pi and the mail server, then refresh.",
						),
					);
				if (sync) return reject(new MailError(imapFailure(stderr, !!options.microsoft, options.google)));
				const detail = /syntax|query parser|parse query/i.test(stderr)
					? "Invalid Notmuch query. See help search-terms."
					: args[0] === "help"
						? "Notmuch help failed. Check that man and the Notmuch manual pages are installed."
						: args[0] === "new"
							? `Notmuch could not update the search index (exit ${code}). Check storage and permissions on Pi, then refresh.`
							: `Notmuch ${args[0]} failed (${code}). Check arguments and index.`;
				return reject(new MailError(detail));
			}
			resolve(Buffer.concat(chunks));
		});
		proc.stdin!.on("error", () => {}).end(options.input ?? "");
		if (options.secret) {
			const fd = proc.stdio[3] as import("node:stream").Writable;
			fd.on("error", () => {});
			fd.end(options.secret);
		}
	});
}
