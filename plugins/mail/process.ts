import { spawn } from "node:child_process";
import { join } from "node:path";

export class MailError extends Error {}
export function problem(e: unknown) {
	return e instanceof MailError
		? e.message
		: "Mail operation failed. Check server storage and the installed mail tools.";
}
export type Options = {
	microsoft?: boolean;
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
	return new Promise<Buffer>((resolve, reject) => {
		const proc = spawn(exe, args, {
			cwd: root,
			env,
			stdio: ["pipe", "pipe", "pipe", options.secret ? "pipe" : "ignore"],
			signal: options.signal,
			timeout: options.timeout ?? 30000,
			killSignal: "SIGKILL",
		});
		let size = 0,
			stderr = "",
			tooLarge = false;
		const chunks: Buffer[] = [];
		proc.stdout!.on("data", (chunk: Buffer) => {
			size += chunk.length;
			if (size > (options.limit ?? 1048576)) {
				tooLarge = true;
				proc.kill("SIGKILL");
			} else chunks.push(chunk);
		});
		proc.stderr!.on("data", (chunk) => {
			if (stderr.length < 4096) stderr += chunk.toString();
		});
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
			if (code === null) return reject(new MailError(`${tool} timed out or was stopped.`));
			if (code !== 0) {
				// Do not return command logs (connection details, addresses, paths) to the client.
				const detail = sync
					? /uidvalidity/i.test(stderr)
						? "Folder UID validity changed. Local sync state retained; investigate before retrying."
						: options.microsoft && /mechanism|sasl plugin/i.test(stderr)
							? "Microsoft IMAP requires SASL XOAUTH2. Check libsasl2-modules-kdexoauth2 on the server."
							: /authenticat|login failed|credentials|password/i.test(stderr)
								? options.microsoft
									? "Microsoft IMAP authentication failed. Check the mailbox address, IMAP access and consent, then reconnect in Settings."
									: "IMAP authentication failed. Check username and app password."
								: /certificate|TLS|SSL/i.test(stderr)
									? "TLS verification or negotiation failed. Check hostname and port."
									: "IMAP sync failed. Check connectivity, server settings and local storage."
					: /syntax|query parser|parse query/i.test(stderr)
						? "Invalid Notmuch query. See help search-terms."
						: args[0] === "help"
							? "Notmuch help failed. Check that man and the Notmuch manual pages are installed."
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
