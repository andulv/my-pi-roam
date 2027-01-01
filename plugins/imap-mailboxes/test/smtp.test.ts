import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { once } from "node:events";
import { createServer, type Socket } from "node:net";
import { it, type TestContext } from "node:test";
import { createSecureContext, TLSSocket } from "node:tls";
import SMTPConnection from "nodemailer/lib/smtp-connection";
import type { Draft } from "../contract.ts";
import { MailError } from "../process.ts";
import { outgoing, submit, verify } from "../smtp.ts";
import type { Account } from "../sync.ts";

const account: Account = {
	host: "imap.example.invalid",
	port: 993,
	user: "login",
	email: "me@example.invalid",
	minutes: 0,
	token: "unused",
};
const settings = { host: "smtp.example.invalid", port: 587, sentFolder: "" };
const bytes = Buffer.from("fixture");
const signal = new AbortController().signal;
const draft: Draft = {
	mode: "reply",
	from: account.email!,
	to: ['"Smith, Jo" <jo@example.invalid>'],
	cc: ["Åse <ase@example.invalid>"],
	bcc: ["hidden@example.invalid", "Another hidden recipient with a long name <other@example.invalid>"],
	inReplyTo: "old@example.invalid",
	subject: "Example",
	body: "<p>Bcc: body</p><p>.</p>",
};

it("builds one immutable message, removing only the folded Bcc header for SMTP", async () => {
	const { id, from, to, sent, wire } = await outgoing(account, draft);
	assert.match(id, /^[a-f0-9-]{36}@example\.invalid$/);
	assert.notEqual((await outgoing(account, draft)).id, id);
	assert.equal(from, account.email);
	assert.deepEqual(to, [
		"jo@example.invalid",
		"ase@example.invalid",
		"hidden@example.invalid",
		"other@example.invalid",
	]);
	assert.ok(sent.includes(`Message-ID: <${id}>`));
	assert.ok(sent.includes("In-Reply-To: <old@example.invalid>"));
	assert.ok(/\r\nBcc: hidden@example\.invalid,[^\r]*\r\n[ \t]/.test(sent.toString()));
	assert.ok(!wire.includes("hidden") && !wire.includes("other@example.invalid") && wire.includes("Bcc: body"));
	assert.ok(sent.toString().replace(/\r\nBcc:[^\r]*(?:\r\n[ \t][^\r]*)*/, "") === wire.toString());
	const blind = await outgoing(account, { ...draft, to: [], cc: [] });
	assert.equal(blind.to.length, 2);
	assert.ok(!blind.wire.includes("hidden"));
});

it("won't guess at recipients, accept another sender or inject headers", async () => {
	for (const value of [
		"",
		"unfinished@",
		"a..b@example.invalid",
		"a@-bad.invalid",
		"ok@example.invalid, bad",
		"a@b.c <d@e.f>",
		"a@b.c\r\nBcc: b@c.d",
	])
		await assert.rejects(outgoing(account, { ...draft, bcc: [value] }), MailError);
	for (const patch of [
		{ to: [], cc: [], bcc: [] },
		{ from: "other@example.invalid" },
		{ subject: "foo\nbar" },
		{ references: ["bad\rheader"] },
	])
		await assert.rejects(outgoing(account, { ...draft, ...patch }), MailError);
});

// Real TLS and Nodemailer, but redirect the socket to an ephemeral loopback
// listener and trust only its throwaway self-signed certificate in this client.
async function fixture(t: TestContext, implicit = false) {
	const result = spawnSync("openssl", [
		..."req -new -x509 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes -days 1".split(" "),
		"-subj",
		`/CN=${settings.host}`,
		"-keyout",
		"-",
		"-out",
		"-",
	]);
	assert.equal(result.status, 0);
	const secureContext = createSecureContext({ key: result.stdout, cert: result.stdout });
	const state = {
		trusted: true,
		tls: true,
		auth: true,
		advertise: true,
		pipeline: true,
		refuse: false,
		final: "250 queued",
		logins: [] as string[],
		recipients: [] as string[],
		messages: 0,
		data: "",
		cancel: () => {},
	};
	function speak(socket: Socket, secure: boolean) {
		let pending = "";
		let data = false;
		socket.on("error", () => {});
		socket.on("data", function receive(chunk) {
			pending += chunk.toString();
			while (pending.includes("\r\n")) {
				const line = pending.slice(0, pending.indexOf("\r\n"));
				pending = pending.slice(line.length + 2);
				if (data) {
					if (line !== ".") {
						state.data += `${line.replace(/^\.\./, ".")}\r\n`;
						continue;
					}
					state.messages++;
					state.cancel();
					if (!state.final) return socket.destroy();
					socket.write(`${state.final}\r\n`);
				} else if (line.startsWith("EHLO")) {
					const extensions = ["250-test"];
					if (state.pipeline) extensions.push("250-PIPELINING");
					if (!secure && state.tls) extensions.push("250-STARTTLS");
					if (state.advertise) extensions.push("250-AUTH PLAIN XOAUTH2");
					socket.write(`${extensions.join("\r\n")}\r\n250 OK\r\n`);
				} else if (line === "STARTTLS" && state.tls) {
					socket.off("data", receive);
					socket.write("220 Ready\r\n");
					return speak(new TLSSocket(socket, { isServer: true, secureContext }), true);
				} else if (line.startsWith("AUTH ")) {
					state.logins.push(line.split(" ")[1]);
					socket.write(state.auth ? "235 OK\r\n" : "535 confidential\r\n");
				} else if (line.startsWith("MAIL FROM:")) socket.write("250 OK\r\n");
				else if (line.startsWith("RCPT TO:")) {
					state.recipients.push(line.slice(9, -1));
					socket.write(state.refuse && line.includes("ase@") ? "550 denied\r\n" : "250 OK\r\n");
				} else if (line === "DATA") {
					data = true;
					socket.write("354 Go\r\n");
				} else socket.write("500 unavailable\r\n");
			}
		});
	}
	const server = createServer((raw) => {
		const socket = implicit ? new TLSSocket(raw, { isServer: true, secureContext }) : raw;
		speak(socket, implicit);
		socket.write("220 SMTP\r\n");
	});
	server.listen(0, "127.0.0.1");
	await once(server, "listening");
	t.after(() => {
		server.close();
	});
	const address = server.address();
	assert.ok(address && typeof address !== "string");
	const connect = SMTPConnection.prototype.connect;
	t.mock.method(SMTPConnection.prototype, "connect", function (this: SMTPConnection, done: () => void) {
		this.host = "127.0.0.1";
		this.port = address.port;
		this.servername = settings.host;
		if (state.trusted) this.options.tls = { ...this.options.tls, ca: result.stdout };
		connect.call(this, done);
	});
	return state;
}

it("requires verified STARTTLS and authentication and never sends on verify", async (t) => {
	const state = await fixture(t);
	await assert.rejects(verify(account, { ...settings, host: "other.invalid" }, bytes, signal), /supported/);
	await assert.rejects(verify(account, { ...settings, port: 25 }, bytes, signal), /supported/);
	state.tls = false;
	await assert.rejects(verify(account, settings, bytes, signal), /TLS/);
	state.tls = true;
	state.trusted = false;
	await assert.rejects(verify(account, settings, bytes, signal), /TLS/);
	state.trusted = true;
	state.advertise = false;
	await assert.rejects(verify(account, settings, bytes, signal), /authentication/);
	assert.equal(state.logins.length, 0);
	state.advertise = true;
	state.auth = false;
	await assert.rejects(
		verify(account, settings, bytes, signal),
		(error: Error) =>
			error instanceof MailError && /authentication/.test(error.message) && !error.message.includes("confidential"),
	);
	state.auth = true;
	await verify(
		{ ...account, microsoft: { client: "", identity: "", smtp: true } },
		{ ...settings, host: "smtp.office365.com" },
		bytes,
		signal,
	);
	assert.deepEqual(state.logins, ["PLAIN", "XOAUTH2"]);
	assert.equal(state.recipients.length, 0);
});

it("submits exactly the wire copy to all recipients over implicit TLS", async (t) => {
	const state = await fixture(t, true);
	const message = await outgoing(account, draft);
	assert.equal(await submit(account, { ...settings, port: 465 }, bytes, signal, message), "accepted");
	assert.deepEqual(state.recipients, message.to);
	assert.equal(state.messages, 1);
	assert.ok(state.data === message.wire.toString());
});

it("never transmits even an empty message on a partial RCPT refusal, including PIPELINING", async (t) => {
	const state = await fixture(t);
	state.refuse = true;
	for (state.pipeline of [true, false])
		await assert.rejects(submit(account, settings, bytes, signal, await outgoing(account, draft)), /recipients/);
	assert.equal(state.messages, 0);
	assert.ok(!state.data);
});

it("distinguishes final rejection from uncertain acceptance without retry", async (t) => {
	const state = await fixture(t);
	for (const [response, expected] of [
		["550 refused", "rejected"],
		["450 busy", "rejected"],
		["", "unknown"],
		["unexpected", "unknown"],
		["550-bad\r\n250 OK", "unknown"],
	]) {
		state.final = response;
		assert.equal(await submit(account, settings, bytes, signal, await outgoing(account, draft)), expected);
	}
	const controller = new AbortController();
	state.cancel = () => controller.abort();
	assert.equal(await submit(account, settings, bytes, controller.signal, await outgoing(account, draft)), "unknown");
	assert.equal(state.messages, 6);
});
