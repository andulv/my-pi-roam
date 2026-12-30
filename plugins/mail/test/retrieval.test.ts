import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { once } from "node:events";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import { createServer } from "node:tls";
import { download, folders, list, openMail, run } from "../index.ts";
import { execute } from "../process.ts";
import { index, prepare, syncConfig } from "../sync.ts";

const message = `From: Trial <trial@example.org>
To: Test <test@example.org>
Subject: Synthetic invoice
Message-ID: <fixture@example.org>
Date: Fri, 20 Feb 2026 00:05:17 +0000
MIME-Version: 1.0
Content-Type: multipart/mixed; boundary="fixture"

--fixture
Content-Type: text/plain

The blue invoice is here.
--fixture
Content-Type: application/octet-stream; name="bill.txt"
Content-Disposition: attachment; filename="bill.txt"
Content-Transfer-Encoding: base64

YWJj
--fixture--
`.replaceAll("\n", "\r\n");
it(
	"pulls over TLS three times, uses PEEK without mutations, indexes and reads the MIME attachment",
	{ timeout: 25000 },
	async () => {
		const root = await mkdtemp(join(tmpdir(), "roam-mail-"));
		const key = join(root, "key.pem"),
			cert = join(root, "cert.pem");
		execFileSync(
			"openssl",
			[
				"req",
				"-x509",
				"-newkey",
				"rsa:2048",
				"-nodes",
				"-keyout",
				key,
				"-out",
				cert,
				"-days",
				"1",
				"-subj",
				"/CN=localhost",
				"-addext",
				"subjectAltName=DNS:localhost",
			],
			{ stdio: "ignore" },
		);
		const commands: string[] = [];
		let seen = false;
		let exists = true;
		const server = createServer({ key: await readFile(key), cert: await readFile(cert) }, (socket) => {
			socket.setTimeout(5000, () => socket.destroy());
			let buf = "";
			const send = (s: string) => socket.write(`${s}\r\n`);
			send("* OK [CAPABILITY IMAP4rev1 UIDPLUS] ready");
			socket.on("data", (chunk) => {
				buf += chunk.toString();
				let n = buf.indexOf("\r\n");
				while (n >= 0) {
					const line = buf.slice(0, n);
					buf = buf.slice(n + 2);
					n = buf.indexOf("\r\n");
					const [tag, cmd, ...rest] = line.split(" ");
					const args = rest.join(" ");
					commands.push(`${cmd} ${args}`);
					switch (cmd) {
						case "CAPABILITY":
							send("* CAPABILITY IMAP4rev1 UIDPLUS");
							break;
						case "LOGIN":
							if (!args.includes("test-only")) {
								send(`${tag} NO login failed`);
								continue;
							}
							break;
						case "LIST":
							send('* LIST (\\HasNoChildren) "/" "INBOX"');
							break;
						case "SELECT":
							send("* FLAGS (\\Seen \\Deleted)");
							send(`* ${exists ? 1 : 0} EXISTS`);
							send("* 0 RECENT");
							send("* OK [UIDVALIDITY 101] valid");
							send("* OK [UIDNEXT 2] next");
							break;
						case "UID":
							if (!args.startsWith("FETCH ")) {
								send(`${tag} BAD mutation`);
								continue;
							}
							if (exists && /^FETCH 1(?:[: ,]|$)/.test(args)) {
								const flags = seen ? "\\Seen" : "";
								if (args.includes("BODY.PEEK[]"))
									send(`* 1 FETCH (UID 1 FLAGS (${flags}) BODY[] {${message.length}}\r\n${message})`);
								else send(`* 1 FETCH (UID 1 FLAGS (${flags}))`);
							}
							break;
						case "LOGOUT":
							send("* BYE");
							socket.end(`${tag} OK done\r\n`);
							continue;
						default:
							send(`${tag} BAD unknown`);
							continue;
					}
					send(`${tag} OK done`);
				}
			});
		});
		try {
			server.listen(0, "127.0.0.1");
			await once(server, "listening");
			const addr = server.address();
			assert.ok(addr && typeof addr === "object");
			await prepare(root);
			const account = { host: "localhost", user: "fixture", port: addr.port, minutes: 0 };
			const config = syncConfig(account).replace("TLSType IMAPS", `TLSType IMAPS\nCertificateFile "${cert}"`);
			await writeFile(join(root, ".mbsyncrc"), config);
			const refresh = async () => {
				await execute(root, "mbsync", ["-q", "-c", ".mbsyncrc", "pull"], {
					secret: Buffer.from("test-only"),
					timeout: 7000,
				});
				await index(root);
			};
			await refresh();
			assert.deepEqual(await folders(root), [{ name: "Inbox", total: 1, unread: 1 }]);
			const result = await list(root, {
				folder: "Inbox",
				query: "from:trial and attachment:txt",
				threads: false,
				offset: 0,
			});
			assert.equal(result.rows.length, 1);
			const id = result.rows[0].id;
			const [letter] = await openMail(root, id, false);
			assert.match(letter.plain, /blue invoice/);
			assert.equal(letter.files[0].name, "bill.txt");
			assert.equal(Buffer.from(await download(root, id, letter.files[0].part)).toString(), "abc");
			const threads = await list(root, { folder: "", query: "invoice", threads: true, offset: 0 });
			assert.equal((await openMail(root, threads.rows[0].id, true))[0].id, id);
			assert.equal((await run(root, "count", ["tag:unread"])).trim(), "1");
			assert.ok(!(await run(root, "show", ["--format=json", "*"])).includes(root));
			seen = true;
			await refresh();
			assert.equal((await run(root, "count", ["tag:unread"])).trim(), "0");
			assert.equal((await run(root, "count", ["*"])).trim(), "1");
			exists = false;
			await refresh();
			assert.equal((await run(root, "count", ["*"])).trim(), "0");
			assert.ok(commands.some((c) => c.includes("BODY.PEEK[]")));
			assert.ok(
				commands.every(
					(c) => /^(?:CAPABILITY |LOGIN |LIST |SELECT |UID FETCH |LOGOUT )/.test(c) && !c.includes("BODY["),
				),
			);
		} catch (e) {
			console.log(commands);
			throw e;
		} finally {
			server.close();
			await rm(root, { recursive: true, force: true });
		}
	},
);
it("reads the installed Notmuch manuals for allowed topics only", async () => {
	const root = await mkdtemp(join(tmpdir(), "roam-help-"));
	try {
		for (const topic of ["search", "show", "count", "address", "search-terms"]) {
			const manual = await run(root, "help", [topic]);
			assert.ok(manual.toLowerCase().includes(`notmuch-${topic}(`));
		}
		await assert.rejects(run(root, "help", ["setup"]), /Read-only Notmuch/);
		await assert.rejects(run(root, "help", ["search", "--help"]), /Read-only Notmuch/);
	} finally {
		await rm(root, { recursive: true, force: true });
	}
});
it("blocks overrides and non-reader commands", async () => {
	for (const args of [["--config=/tmp/a"], ["--output=files"], ["--input=/tmp/a"], ["--decrypt=stash"]])
		await assert.rejects(run("/tmp", "search", args), /Unsupported option/);
	assert.throws(() => syncConfig({ host: "example.org\nSync Push", user: "ann", port: 993, minutes: 5 }));
});
it("isolates indexes and paginates a nested folder with spaces and non-ASCII text", async () => {
	const root = await mkdtemp(join(tmpdir(), "roam-isolated-"));
	try {
		const other = join(root, "second");
		const box = join(root, "first");
		const folder = "Projects/Årsregnskap 2026";
		for (const account of [box, other]) {
			await prepare(account);
			for (const dir of ["cur", "new", "tmp"])
				await mkdir(join(account, "Maildir", folder, dir), { recursive: true });
		}
		for (let i = 0; i < 43; i++)
			await writeFile(
				join(box, "Maildir", folder, "new", `m${i}`),
				message.replace("fixture@example.org", `msg${i}@example.org`),
			);
		await index(box);
		await index(other);
		assert.equal((await run(other, "count", ["*"])).trim(), "0");
		assert.equal((await folders(box))[0].total, 43);
		const q = { folder, query: "from:trial", threads: false, offset: 0 };
		const first = await list(box, q);
		const second = await list(box, { ...q, offset: 40 });
		assert.ok(first.more);
		assert.equal(first.rows.length, 40);
		assert.ok(!second.more);
		assert.equal(second.rows.length, 3);
		assert.equal(new Set([...first.rows, ...second.rows].map((r) => r.id)).size, 43);
		assert.match(await run(box, "address", ["--output=sender", "--deduplicate=address", "*"]), /trial@example.org/);
	} finally {
		await rm(root, { recursive: true, force: true });
	}
});
