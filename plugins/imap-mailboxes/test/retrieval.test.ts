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
import { ImportProgress } from "../progress.ts";
import { checkLogin, index, prepare, syncConfig } from "../sync.ts";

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
for (const oauth of [false, true])
	it(
		`${oauth ? "XOAUTH2" : "Password"}: pulls over TLS three times, uses PEEK without mutations, indexes and reads the MIME attachment`,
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
			const password = oauth ? "a".repeat(7200) : "test-only";
			const user = "fixture@example.invalid";
			const capabilities = oauth ? "IMAP4rev1 UIDPLUS SASL-IR AUTH=XOAUTH2" : "IMAP4rev1 UIDPLUS";
			let authenticated = 0;
			let seen = false;
			let exists = true;
			const server = createServer({ key: await readFile(key), cert: await readFile(cert) }, (socket) => {
				socket.setTimeout(5000, () => socket.destroy());
				let buf = "";
				const send = (s: string) => socket.write(`${s}\r\n`);
				send(`* OK [CAPABILITY ${capabilities}] ready`);
				socket.on("data", (chunk) => {
					buf += chunk.toString();
					let n = buf.indexOf("\r\n");
					while (n >= 0) {
						const line = buf.slice(0, n);
						buf = buf.slice(n + 2);
						n = buf.indexOf("\r\n");
						const [tag, cmd, ...rest] = line.split(" ");
						const args = rest.join(" ");
						commands.push(`${cmd} ${cmd === "AUTHENTICATE" || cmd === "LOGIN" ? "" : args}`);
						switch (cmd) {
							case "CAPABILITY":
								send(`* CAPABILITY ${capabilities}`);
								break;
							case "AUTHENTICATE":
								assert.ok(oauth && rest[0] === "XOAUTH2");
								assert.ok(
									Buffer.from(rest[1], "base64").toString() ===
										`user=${user}\x01auth=Bearer ${password}\x01\x01`,
								);
								authenticated++;
								break;
							case "LOGIN":
								assert.ok(!oauth);
								authenticated++;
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
				const account = oauth
					? {
							host: "outlook.office365.com",
							user,
							port: 993,
							minutes: 0,
							microsoft: { identity: "test", client: "test" },
						}
					: { host: "localhost", user, port: addr.port, minutes: 0 };
				const config = syncConfig(account)
					.replace("Host outlook.office365.com\nPort 993", `Host localhost\nPort ${addr.port}`)
					.replace("TLSType IMAPS", `TLSType IMAPS\nCertificateFile "${cert}"`);
				await writeFile(join(root, ".mbsyncrc"), config);
				if (!oauth) {
					await assert.rejects(checkLogin(root, Buffer.from("incorrect")), /IMAP authentication failed/);
					await checkLogin(root, Buffer.from(password));
					assert.equal(authenticated, 2);
					assert.ok(commands.some((c) => c.startsWith("LIST ")));
					assert.ok(!commands.some((c) => /^(?:UID |SELECT )/.test(c)));
					authenticated = 0;
				}
				const refresh = async (progress?: ImportProgress) => {
					await execute(root, "mbsync", [...(progress ? [] : ["-q"]), "-c", ".mbsyncrc", "pull"], {
						...(progress && { terminal: true, stream: progress.counters }),
						secret: Buffer.from(password),
						timeout: 7000,
					});
					await index(root);
				};
				const progress = new ImportProgress();
				await refresh(progress);
				assert.equal(progress.snapshot().transfer?.received, 1);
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
				assert.equal(letter.files[0].mime, "application/octet-stream");
				await assert.rejects(download(root, id, 1), /Attachment not found/);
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
				assert.equal(authenticated, 3);
				assert.ok(!config.includes(password));
				assert.ok(commands.some((c) => c.includes("BODY.PEEK[]")));
				assert.ok(
					commands.every(
						(c) =>
							/^(?:CAPABILITY |LOGIN |AUTHENTICATE |LIST |SELECT |UID FETCH |LOGOUT )/.test(c) &&
							!c.includes("BODY["),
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
		assert.equal(first.total, 43);
		assert.equal(second.total, 43);
		assert.equal((await list(box, { ...q, query: "id:msg2@example.org" })).total, 1);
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
it("Sent lists recipients for each message and for the latest matching outgoing message per thread", async () => {
	const root = await mkdtemp(join(tmpdir(), "roam-sent-"));
	try {
		await prepare(root);
		for (const folder of ["Sent", "Inbox", "INBOX/Sent Items", "Sendte elementer"])
			for (const dir of ["cur", "new", "tmp"]) await mkdir(join(root, "Maildir", folder, dir), { recursive: true });
		const write = (folder: string, i: number, recipients: string, reply = false) =>
			writeFile(
				join(root, "Maildir", folder, "new", `m${i}`),
				`From: ${folder === "Inbox" ? "Ann <ann@example.org>" : "Me <me@example.org>"}
${recipients}
Subject: Plan ${i}
Date: Fri, 20 Feb 2026 00:05:1${i} +0000
Message-ID: <m${i}@example.org>
${reply ? "In-Reply-To: <m1@example.org>\nReferences: <m1@example.org>\n" : ""}
Test`,
			);
		await write("Sent", 1, "To: Ann <ann@example.org>");
		await write("Sent", 2, "To: Pat <pat@example.org>, Kim <kim@example.org>\nCc: Chris <c@example.org>", true);
		await write("Inbox", 3, "To: Me <me@example.org>", true);
		await write("Sent", 4, "Cc: Sam <sam@example.org>");
		await write("INBOX/Sent Items", 5, "To: Bo <bo@example.org>");
		await write("Sendte elementer", 6, "To: Kai <kai@example.org>");
		await index(root);
		const get = async (folder: string, threads = false, query = "") =>
			(await list(root, { folder, threads, query, offset: 0 })).rows;
		const rows = await get("Sent");
		assert.equal(rows.length, 3);
		assert.deepEqual(rows[1].recipients, {
			to: "Pat <pat@example.org>, Kim <kim@example.org>",
			cc: "Chris <c@example.org>",
		});
		assert.equal(rows[2].recipients?.to, "Ann <ann@example.org>");
		const threads = await get("Sent", true);
		assert.equal(threads.length, 2);
		assert.equal((await list(root, { folder: "Sent", query: "", threads: true, offset: 0 })).total, 2);
		assert.equal(threads[1].count, 3);
		assert.deepEqual(threads[0].recipients, { to: "", cc: "Sam <sam@example.org>" });
		assert.deepEqual(threads[1].recipients, rows[1].recipients);
		assert.deepEqual((await get("Sent", true, "to:ann"))[0].recipients, rows[2].recipients);
		assert.equal((await get("INBOX/Sent Items", true))[0].recipients?.to, "Bo <bo@example.org>");
		assert.equal((await get("Sendte elementer"))[0].recipients?.to, "Kai <kai@example.org>");
		assert.equal((await get("Inbox"))[0].from, "Ann <ann@example.org>");
		assert.equal((await get("Inbox", true))[0].recipients, undefined);
		assert.equal((await get(""))[0].recipients, undefined);
		assert.equal((await openMail(root, rows[1].id, false))[0].from, "Me <me@example.org>");
	} finally {
		await rm(root, { recursive: true, force: true });
	}
});
