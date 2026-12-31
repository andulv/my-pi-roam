import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { once } from "node:events";
import { mkdir, mkdtemp, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it, type TestContext } from "node:test";
import { createServer, getCACertificates, setDefaultCACertificates } from "node:tls";
import type { Binding } from "catherder-google-auth/server";
import { moveOnServer } from "../folder-server.ts";
import { download, folders, list, markRead, openMail, replyReferences, run } from "../index.ts";
import { createFolder } from "../organize.ts";
import { execute, MailError } from "../process.ts";
import { ImportProgress } from "../progress.ts";
import { type Account, checkLogin, imapProvider, index, prepare, syncConfig } from "../sync.ts";

const message = `From: Trial <trial@example.org>
To: Test <test@example.org>
Reply-To: Sales <sales@example.org>
References: <start@example.org> <next@example.org>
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
--fixture
Content-Type: image/png
Content-Disposition: inline
Content-ID: <logo@example.org>
Content-Transfer-Encoding: base64

aW1n
--fixture--
`.replaceAll("\n", "\r\n");
const gmail = { host: "imap.gmail.com", user: "ann@gmail.com", port: 993, minutes: 5 };
const google = {
	binding: {
		by: { person: "ann", workspace: "test", consumer: "mailbox" },
		registration: "test-registration",
		purpose: "gmail-imap",
		client: "test.apps.googleusercontent.com",
		web: true,
	} as Binding,
	identity: "test-subject",
	version: "test-version",
	scopes: ["openid", "email", "https://mail.google.com/"],
};
const generic = { user: "fixture@example.invalid", port: 993, minutes: 0 };
const microsoft = { identity: "test", client: "test" };
const allMail = "[Gmail]/All e-post";
const wireLabel = "Prosjekter/&AMU-rsrapport 2026"; // IMAP modified UTF-7
const localLabel = "Prosjekter/Årsrapport 2026";

async function tlsMailbox(t: TestContext, account: Omit<Account, "token">, mechanism: "LOGIN" | "PLAIN" | "XOAUTH2") {
	const root = await mkdtemp(join(tmpdir(), "roam-mail-"));
	t.after(() => rm(root, { recursive: true, force: true }));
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
	const { user, host } = account;
	const oauth = mechanism === "XOAUTH2";
	const password = oauth ? "a".repeat(7200) : "abcdefghijklmnop";
	const isGmail = host === gmail.host;
	const capabilities = isGmail
		? "IMAP4rev1 UIDPLUS SASL-IR NAMESPACE X-GM-EXT-1 AUTH=PLAIN AUTH=XOAUTH2"
		: oauth
			? "IMAP4rev1 UIDPLUS SASL-IR AUTH=XOAUTH2"
			: "IMAP4rev1 UIDPLUS";
	// One message, initially present as UID 1 in every selectable folder.
	const mailboxes = isGmail ? ["INBOX", allMail, wireLabel] : ["INBOX"];
	const remote = {
		copies: new Set(mailboxes),
		seen: false,
		dropAt: 0,
		allowMove: true,
		changed: false,
		wrongId: false,
		loseReply: false,
	};
	const delivered: string[] = [];
	let authenticated = 0;
	const server = createServer({ key: await readFile(key), cert: await readFile(cert) }, (socket) => {
		socket.setTimeout(5000, () => socket.destroy());
		let selected = "";
		let continuation = "";
		let buf = "";
		const send = (s: string) => socket.write(`${s}\r\n`);
		const caps = capabilities + (remote.allowMove ? " MOVE" : "");
		send(`* OK [CAPABILITY ${caps}] ready`);
		socket.on("data", (chunk) => {
			buf += chunk.toString();
			let n = buf.indexOf("\r\n");
			while (n >= 0) {
				const line = buf.slice(0, n);
				buf = buf.slice(n + 2);
				n = buf.indexOf("\r\n");
				const [tag, cmd, ...rest] = continuation ? [continuation, "AUTHENTICATE", "PLAIN", line] : line.split(" ");
				continuation = "";
				if (cmd === "AUTHENTICATE" && rest[0] === "PLAIN" && rest.length === 1) {
					continuation = tag;
					send("+ ");
					continue;
				}
				const args = rest.join(" ");
				commands.push(`${cmd} ${cmd === "AUTHENTICATE" || cmd === "LOGIN" ? "" : args}`);
				switch (cmd) {
					case "CAPABILITY":
						send(`* CAPABILITY ${caps}`);
						break;
					case "AUTHENTICATE": {
						authenticated++;
						const response = Buffer.from(rest[1] ?? "", "base64").toString();
						const valid = oauth
							? response === `user=${user}\x01auth=Bearer ${password}\x01\x01`
							: response === `\0${user}\0${password}` || response === `${user}\0${user}\0${password}`;
						if (rest[0] !== mechanism || !valid) {
							send(`${tag} NO authentication failed`);
							continue;
						}
						break;
					}
					case "LOGIN":
						authenticated++;
						if (mechanism !== "LOGIN" || !args.includes(password)) {
							send(`${tag} NO login failed`);
							continue;
						}
						break;
					case "NAMESPACE":
						send('* NAMESPACE (("" "/")) NIL NIL');
						break;
					case "LSUB":
						break;
					case "STATUS":
						send(`* STATUS ${args.split(" (")[0]} (UIDVALIDITY ${remote.changed ? 102 : 101})`);
						break;
					case "CREATE":
						mailboxes.push(args.replaceAll('"', ""));
						break;
					case "LIST":
						if (isGmail) send('* LIST (\\Noselect \\HasChildren) "/" "[Gmail]"');
						for (const box of mailboxes)
							send(`* LIST (\\HasNoChildren${box === allMail ? " \\All" : ""}) "/" "${box}"`);
						break;
					case "SELECT":
						selected = args.replace(/^"(.*)"$/, "$1");
						if (!mailboxes.includes(selected)) {
							send(`${tag} NO unknown mailbox`);
							continue;
						}
						send("* FLAGS (\\Seen \\Deleted)");
						send(`* ${remote.copies.has(selected) ? 1 : 0} EXISTS`);
						send("* 0 RECENT");
						send("* OK [UIDVALIDITY 101] valid");
						send("* OK [UIDNEXT 2] next");
						break;
					case "UID":
						if (args.startsWith("STORE ") && args.includes("+FLAGS") && args.includes("\\Seen")) {
							remote.seen = true;
							break;
						}
						if (args.startsWith("MOVE ") && remote.allowMove) {
							const target = args.slice(7).replaceAll('"', "");
							if (!mailboxes.includes(target) || !remote.copies.delete(selected)) {
								send(`${tag} NO private-fixture-details`);
								continue;
							}
							remote.copies.add(target);
							if (remote.loseReply) {
								socket.destroy();
								return;
							}
							send("* 1 EXPUNGE");
							send(`${tag} OK [COPYUID 101 1 1] done`);
							continue;
						}
						if (!args.startsWith("FETCH ")) {
							send(`${tag} BAD mutation`);
							continue;
						}
						if (remote.copies.has(selected) && /^FETCH 1(?:[: ,]|$)/.test(args)) {
							const flags = remote.seen ? "\\Seen" : "";
							if (args.includes("ENVELOPE"))
								send(
									`* 1 FETCH (UID 1 ENVELOPE (NIL NIL NIL NIL NIL NIL NIL NIL NIL "<${remote.wrongId ? "wrong" : "fixture"}@example.org>"))`,
								);
							else if (args.includes("BODY.PEEK[]")) {
								const literal = `* 1 FETCH (UID 1 FLAGS (${flags}) BODY[] {${Buffer.byteLength(message)}}\r\n`;
								if (remote.dropAt === delivered.length + 1) {
									socket.end(literal + message.slice(0, 30));
									return;
								}
								delivered.push(selected);
								send(`${literal}${message})`);
							} else send(`* 1 FETCH (UID 1 FLAGS (${flags}))`);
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
	t.after(() => {
		server.close();
	});
	server.listen(0, "127.0.0.1");
	await once(server, "listening");
	const addr = server.address();
	assert.ok(addr && typeof addr === "object");
	await prepare(root);
	// Render the real provider config first. Fail closed if it couldn't be redirected to our TLS fixture.
	const render = (settings: Omit<Account, "token">) =>
		syncConfig(settings)
			.replace(`Host ${host}\nPort 993`, `Host localhost\nPort ${addr.port}`)
			.replace("TLSType IMAPS", `TLSType IMAPS\nCertificateFile "${cert}"`);
	const config = render(account);
	assert.deepEqual(config.match(/^Host .+$/gm), ["Host localhost"]);
	assert.deepEqual(config.match(/^Port .+$/gm), [`Port ${addr.port}`]);
	assert.match(config, /^PassCmd "cat <&3"\nTLSType IMAPS$/m);
	assert.match(config, /^Sync Pull\nCreate Near\nRemove None\nExpungeSolo Near$/m);
	if (mechanism !== "LOGIN") assert.ok(config.includes(`AuthMechs ${mechanism}\n`));
	assert.ok(!config.includes(password));
	await writeFile(join(root, ".mbsyncrc"), config);
	if (!oauth)
		await assert.rejects(
			checkLogin(root, account, Buffer.from("incorrect")),
			account.host === gmail.host ? /Google app password/ : /IMAP authentication failed/,
		);
	await checkLogin(root, account, Buffer.from(password));
	assert.equal(authenticated, oauth ? 1 : 2);
	assert.ok(commands.some((c) => c.startsWith("LIST ")));
	assert.ok(!commands.some((c) => /^(?:UID |SELECT )/.test(c)));
	authenticated = 0;
	const refresh = async (progress?: ImportProgress) => {
		await execute(root, "mbsync", [...(progress ? [] : ["-q"]), "-c", ".mbsyncrc", "pull"], {
			...(progress && { terminal: true, stream: progress.counters }),
			secret: Buffer.from(password),
			imap: { provider: imapProvider(account), mode: "manual" },
			timeout: 7000,
		});
		await index(root);
	};
	function verifyPulls(count: number) {
		assert.equal(authenticated, count);
		assert.deepEqual(delivered.toSorted(), mailboxes.toSorted());
		for (const command of commands) {
			assert.match(command, /^(?:CAPABILITY |LOGIN |AUTHENTICATE |NAMESPACE |LIST |SELECT |UID FETCH |LOGOUT )/);
			assert.doesNotMatch(command, /(?:BODY|BINARY)\[|RFC822(?:\.TEXT)?(?:[ )]|$)/i);
		}
	}
	const enable = async () => {
		const previous = getCACertificates();
		t.after(() => setDefaultCACertificates(previous));
		setDefaultCACertificates([await readFile(cert)]);
		const organize = { trashFolder: "Bin" };
		const edited = render({ ...account, organize });
		assert.ok(edited.includes(`Host localhost\nPort ${addr.port}\n`));
		await prepare(root, true);
		await writeFile(join(root, ".mbsyncrc"), edited);
		const local = { ...account, host: "localhost", port: addr.port, organize, token: "fixture" };
		return (from: string, to: string) =>
			moveOnServer(
				root,
				local,
				Buffer.from(password),
				AbortSignal.timeout(5000),
				{ from, to, ids: ["fixture@example.org"] },
				() => {},
			);
	};
	return { root, remote, refresh, verifyPulls, enable, commands };
}

for (const [name, mechanism, account] of [
	["Password", "LOGIN", { ...generic, host: "localhost" }],
	["XOAUTH2", "XOAUTH2", { ...generic, host: "outlook.office365.com", microsoft }],
	["Gmail app password, labels and archive", "PLAIN", gmail],
	["Gmail XOAUTH2, labels and archive", "XOAUTH2", { ...gmail, google }],
] as const)
	it(
		`${name}: pulls over TLS three times, uses PEEK without mutations, indexes and reads the MIME attachment`,
		{ timeout: 25000 },
		async (t) => {
			const { root, remote, refresh, verifyPulls } = await tlsMailbox(t, account, mechanism);
			const isGmail = account.host === gmail.host;
			const progress = new ImportProgress();
			await refresh(progress);
			await progress.measure(root, true);
			assert.equal(progress.snapshot().transfer?.received, remote.copies.size);
			assert.equal(progress.snapshot().downloaded, remote.copies.size);
			const counts = await folders(root);
			assert.deepEqual(
				counts.map((f) => f.name).sort(),
				isGmail ? ["Inbox", localLabel, allMail].sort() : ["Inbox"],
			);
			assert.ok(counts.every((f) => f.total === 1 && f.unread === 1));
			assert.equal(Number(await run(root, "count", ["--output=files", "*"])), remote.copies.size);
			assert.equal(Number(await run(root, "count", ["*"])), 1);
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
			assert.equal(letter.replyTo, "Sales <sales@example.org>");
			assert.deepEqual(await replyReferences(root, id), ["start@example.org", "next@example.org"]);
			assert.equal(letter.files[0].name, "bill.txt");
			assert.equal(letter.files[0].mime, "application/octet-stream");
			assert.equal(letter.files[1].cid, "logo@example.org");
			assert.equal(Buffer.from(await download(root, id, letter.files[1].part)).toString(), "img");
			await assert.rejects(download(root, id, 1), /Attachment not found/);
			assert.equal(Buffer.from(await download(root, id, letter.files[0].part)).toString(), "abc");
			const threads = await list(root, { folder: "", query: "invoice", threads: true, offset: 0 });
			assert.equal((await openMail(root, threads.rows[0].id, true))[0].id, id);
			assert.equal((await run(root, "count", ["tag:unread"])).trim(), "1");
			assert.ok(!(await run(root, "show", ["--format=json", "*"])).includes(root));
			// Read remotely; on Gmail also archive and remove the custom label, retaining only All Mail.
			remote.seen = true;
			if (isGmail) {
				remote.copies.delete("INBOX");
				remote.copies.delete(wireLabel);
			}
			await refresh();
			assert.equal((await run(root, "count", ["tag:unread"])).trim(), "0");
			assert.equal((await run(root, "count", ["*"])).trim(), "1");
			if (isGmail) {
				assert.equal(Number(await run(root, "count", ["--output=files", "*"])), 1);
				const archive = await list(root, { folder: allMail, query: "invoice", threads: false, offset: 0 });
				assert.deepEqual(
					archive.rows.map((row) => row.id),
					[id],
				);
				assert.equal(Buffer.from(await download(root, id, letter.files[0].part)).toString(), "abc");
			}
			remote.copies.clear();
			await refresh();
			assert.equal((await run(root, "count", ["*"])).trim(), "0");
			verifyPulls(3);
		},
	);

it(
	"Gmail XOAUTH2: resumes after a truncated literal without refetching completed copies",
	{ timeout: 25000 },
	async (t) => {
		const { root, remote, refresh, verifyPulls } = await tlsMailbox(t, { ...gmail, google }, "XOAUTH2");
		remote.dropAt = 2;
		await assert.rejects(refresh(), MailError);
		await index(root);
		assert.equal(Number(await run(root, "count", ["--output=files", "*"])), 1);
		remote.dropAt = 0;
		const progress = new ImportProgress();
		await refresh(progress);
		assert.equal(progress.snapshot().transfer?.received, 2);
		await refresh(); // No change on the server.
		assert.equal(Number(await run(root, "count", ["--output=files", "*"])), 3);
		assert.equal(Number(await run(root, "count", ["*"])), 1);
		verifyPulls(3);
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

it("keeps Gmail pull-only by default, enables flags and folder creation but not uploads after opt-in", () => {
	const account = { ...generic, host: "imap.gmail.com" };
	for (const credentials of [account, { ...account, google }]) {
		assert.match(syncConfig(credentials), /^Sync Pull\nCreate Near$/m);
		const edit = syncConfig({ ...credentials, organize: { trashFolder: "[Gmail]/Trash" } });
		assert.match(edit, /^Sync Pull PushFlags\nCreate Both\nRemove None\nExpungeSolo Near$/m);
		assert.doesNotMatch(edit, /PushNew|PushOld|PushGone|ExpungeSolo Far/);
		assert.throws(() => syncConfig({ ...credentials, port: 143 }), /993/);
		assert.throws(() => syncConfig({ ...credentials, microsoft }), /Gmail/);
		assert.throws(() => syncConfig({ ...credentials, user: "someone" }), /address/);
	}
	assert.throws(() => syncConfig({ ...account, google, host: "imap.example.com" }), /Gmail/);
});

for (const mechanism of ["PLAIN", "XOAUTH2"] as const)
	it(`Organizing (${mechanism}): create a label, mark seen and move the exact IMAP UID without uploading or deleting`, async (t) => {
		const { root, remote, refresh, enable, commands } = await tlsMailbox(
			t,
			mechanism === "PLAIN" ? gmail : { ...gmail, google },
			mechanism,
		);
		await refresh();
		const move = await enable();
		await createFolder(root, "Trips/2026");
		await createFolder(root, "Bin");
		assert.equal(await markRead(root, ["fixture@example.org"]), 1);
		await refresh();
		assert.ok(remote.seen);
		assert.ok(commands.some((c) => c.includes("CREATE") && c.includes("Trips/2026")));
		// Give the local message a different near UID so using the filename directly would fail.
		const inbox = join(root, "Maildir/Inbox"),
			cur = join(inbox, "cur");
		const [file] = await readdir(cur);
		assert.match(file, /,U=1:/);
		await rename(join(cur, file), join(cur, file.replace(",U=1:", ",U=7:")));
		const state = join(inbox, ".mbsyncstate"),
			epoch = join(inbox, ".uidvalidity");
		await writeFile(
			state,
			(await readFile(state, "utf8")).replace(/^1 1 /m, "1 7 ").replace(/^MaxPushedUid 1$/m, "MaxPushedUid 7"),
		);
		await writeFile(epoch, (await readFile(epoch, "utf8")).replace(/\n1\n$/, "\n7\n"));
		await index(root);
		const relocate = () => move("Inbox", "Trips/2026");
		remote.allowMove = false;
		await assert.rejects(relocate(), /native IMAP/);
		remote.allowMove = true;
		remote.changed = true;
		await assert.rejects(relocate(), /identity changed/);
		remote.changed = false;
		remote.wrongId = true;
		assert.equal((await relocate()).changed, 0);
		remote.wrongId = false;
		assert.ok(!commands.some((c) => c.startsWith("UID MOVE")));
		assert.deepEqual(await relocate(), { changed: 1, failed: [] });
		assert.deepEqual(remote.copies, new Set([wireLabel, allMail, "Trips/2026"]));
		await refresh();
		const count = async (folder: string) => Number(await run(root, "count", [`folder:"${folder}"`]));
		assert.equal(await count("Inbox"), 0);
		assert.equal(await count("Trips/2026"), 1);
		assert.equal(await count(localLabel), 1);
		remote.loseReply = true;
		await assert.rejects(move("Trips/2026", "Bin"), /not confirmed/);
		await refresh();
		assert.equal(await count("Bin"), 1);
		assert.equal(await count("Trips/2026"), 0);
		assert.equal(commands.filter((c) => c.startsWith("UID MOVE")).length, 2);
		assert.doesNotMatch(commands.join("\n"), /APPEND|COPY |EXPUNGE|\\Deleted/);
	});
