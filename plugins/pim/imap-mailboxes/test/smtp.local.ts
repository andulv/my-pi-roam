import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { once } from "node:events";
import { createInterface } from "node:readline";
import { it } from "node:test";
import { createServer } from "node:tls";
import SMTPConnection from "nodemailer/lib/smtp-connection";
import { outgoing, submit } from "../smtp.ts";

// Only a real Nodemailer transaction verifies when DATA begins relative to pipelined RCPT replies.
it("sends nothing on partial refusal, and never treats a missing final reply as a rejection", async (t) => {
	const host = "smtp.example.invalid";
	const pem = execFileSync(
		"openssl",
		`req -new -x509 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes -days 1 -subj /CN=${host} -keyout - -out -`.split(
			" ",
		),
		{ stdio: ["ignore", "pipe", "ignore"] },
	);
	let refuse = true,
		final = "250 queued";
	const data: string[] = [];
	const server = createServer({ cert: pem, key: pem }, (socket) => {
		let sending = false;
		const reply = (text: string) => socket.write(`${text}\r\n`);
		reply("220 Ready");
		createInterface({ input: socket, crlfDelay: Infinity }).on("line", (line) => {
			if (sending) {
				data.push(line);
				if (line === ".") {
					if (final) reply(final);
					else socket.destroy();
				}
			} else if (line.startsWith("EHLO")) reply("250-local\r\n250-PIPELINING\r\n250 AUTH PLAIN");
			else if (line.startsWith("AUTH ")) reply("235 OK");
			else if (line.startsWith("MAIL FROM:")) reply("250 OK");
			else if (line.startsWith("RCPT TO:")) reply(refuse && line.includes("two@") ? "550 refused" : "250 OK");
			else if (line === "DATA") {
				sending = true;
				reply("354 Go");
			} else reply("500 unsupported");
		});
	});
	server.listen(0, "127.0.0.1");
	await once(server, "listening");
	t.after(() => {
		server.close();
	});
	const addr = server.address();
	assert.ok(addr && typeof addr !== "string");
	// Redirect only this client's socket. No external address, global TLS changes or real credentials.
	const connect = SMTPConnection.prototype.connect;
	t.mock.method(SMTPConnection.prototype, "connect", function (this: SMTPConnection, done: () => void) {
		this.host = "127.0.0.1";
		this.port = addr.port;
		this.servername = host;
		this.options.tls = { ...this.options.tls, ca: pem };
		connect.call(this, done);
	});
	const account = { host: "imap.example.invalid", user: "me@example.invalid", port: 993, token: "", minutes: 0 };
	const message = await outgoing(account, {
		mode: "new",
		from: account.user,
		to: ["one@example.invalid", "two@example.invalid"],
		cc: [],
		bcc: [],
		subject: "local only",
		body: "<p>Hello</p>",
	});
	const send = () =>
		submit(account, { host, port: 465, sentFolder: "" }, Buffer.from("local"), new AbortController().signal, message);
	await assert.rejects(send(), /recipients/);
	assert.deepEqual(data, []); // Even a lone dot would submit an empty message.
	refuse = false;
	assert.equal(await send(), "accepted");
	final = "550 refused";
	assert.equal(await send(), "rejected");
	final = "";
	assert.equal(await send(), "unknown");
	assert.equal(data.filter((line) => line === ".").length, 3);
});
