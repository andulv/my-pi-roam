import { Readable } from "node:stream";
import { TLSSocket } from "node:tls";
import SMTPConnection, { type SMTPConnectionEnvelope } from "nodemailer/lib/smtp-connection";
import XOAuth2 from "nodemailer/lib/xoauth2";
import type { Sending } from "./contract.ts";
import type { Outgoing } from "./mime.ts";
import { MailError } from "./process.ts";
import { smtpHosts } from "./sending.ts";
import { type Account, isGmail } from "./sync.ts";

export { type Outgoing, outgoing } from "./mime.ts";

type Outcome = "accepted" | "rejected" | "unknown";

export async function verify(
	account: Account,
	settings: Sending,
	bytes: Uint8Array,
	signal: AbortSignal,
): Promise<void> {
	await session(account, settings, bytes, signal);
}

export async function submit(
	account: Account,
	settings: Sending,
	bytes: Uint8Array,
	signal: AbortSignal,
	message: Outgoing,
): Promise<Outcome> {
	return session(account, settings, bytes, signal, message);
}

// A malformed or contradictory multiline reply is not a definite result.
function reply(value: string | false | undefined) {
	return value ? /^(\d{3})(?:-[^\r\n]*\n\1)*(?: [^\r\n]*)?$/.exec(value)?.[1] : undefined;
}

// One authenticated connection and at most one transaction. No pooling, token
// refresh or transport retries. Never propagate library errors or server text.
async function session(
	account: Account,
	settings: Sending,
	bytes: Uint8Array,
	signal: AbortSignal,
	message?: Outgoing,
): Promise<Outcome> {
	const { host, port } = settings;
	const { user, microsoft, google } = account;
	const allowed = smtpHosts({
		host: account.host,
		user,
		microsoft: !!microsoft,
		gmail: isGmail(account) ? "gmail" : undefined,
	});
	if (!allowed.includes(host) || !(port === 587 || (port === 465 && !microsoft)))
		throw new MailError("Choose a supported SMTP server and port for this mailbox.");
	if (microsoft && microsoft.binding?.purpose !== "imap-smtp")
		throw new MailError("Sign in with Microsoft again to allow sending mail.");
	if (!user || !bytes.length) throw new MailError("Reconnect the mailbox before testing SMTP.");
	if (signal.aborted) throw new MailError("SMTP connection cancelled.");

	const connection = new SMTPConnection({
		host,
		port,
		secure: port === 465,
		requireTLS: true,
		tls: { rejectUnauthorized: true, minVersion: "TLSv1.2" },
		connectionTimeout: 20000,
		socketTimeout: 60000,
		socketCloseTimeout: 0,
	});
	// An abort or disconnect can end the session without a command callback.
	const close = () => connection.close();
	const closed = new Promise<never>((_, reject) => {
		connection.on("error", reject);
		connection.on("end", reject);
	});
	function command(run: (done: (error?: Error | null) => void) => void) {
		const result = new Promise<void>((resolve, reject) => run((error) => (error ? reject(error) : resolve())));
		return Promise.race([result, closed]);
	}
	let started = false;
	let failure = "Could not establish a verified TLS connection. Check the SMTP server, port and network.";
	signal.addEventListener("abort", close, { once: true });
	try {
		await command((done) => connection.connect(done));
		if (!(connection._socket instanceof TLSSocket) || !connection._socket.authorized) throw new MailError(failure);
		failure = "SMTP authentication failed. Check the mailbox credentials and whether SMTP AUTH is enabled.";
		if (!connection.allowsAuth) throw new MailError(failure);
		const secret = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString();
		const auth =
			microsoft || google
				? {
						user,
						oauth2: new XOAuth2({
							user,
							accessToken: secret,
							provisionCallback: (_user, _renew, done) => done(new Error("Sign in again.")),
						}),
					}
				: { user, pass: secret };
		await command((done) => connection.login(auth, done));
		if (!connection.authenticated || reply(connection.lastServerResponse) !== "235") throw new MailError(failure);
		if (!message) return "accepted"; // Verification stops at AUTH.

		failure = "SMTP could not start the message. Check the sender, recipients and message size.";
		const { from, to, wire } = message;
		const envelope: Partial<SMTPConnectionEnvelope> = { from, to, size: wire.length };
		// Nodemailer 11 records every RCPT result on the supplied envelope,
		// then pipes the source after DATA (possibly all pipelined). Gate
		// the first byte here, not in the much later send callback. Close
		// without ending the stream: even a lone dot could submit mail.
		const source = new Readable({
			read() {
				if (
					envelope.rejected?.length !== 0 ||
					envelope.accepted?.length !== to.length ||
					reply(connection.lastServerResponse) !== "354"
				) {
					failure = "SMTP did not accept all recipients. Check the addresses. No message was sent.";
					return close();
				}
				started = true;
				this.push(wire);
				this.push(null);
			},
		});
		const result = new Promise<Outcome>((resolve, reject) => {
			connection.send(envelope, source, (error, info) => {
				if (!started) return reject(new MailError(failure));
				if (!error && reply(info.response) === "250") return resolve("accepted");
				if (error?.code === "EMESSAGE" && error.command === "DATA" && /^[45]/.test(reply(error.response) ?? ""))
					return resolve("rejected");
				resolve("unknown");
			});
		});
		return await Promise.race([result, closed]);
	} catch {
		// Once bytes might have left Pi, a disconnect (including cancellation)
		// cannot establish that the provider did not accept the message.
		if (started) return "unknown";
		throw new MailError(signal.aborted ? "SMTP connection cancelled." : failure);
	} finally {
		signal.removeEventListener("abort", close);
		close();
	}
}
