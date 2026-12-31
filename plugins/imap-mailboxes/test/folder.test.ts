import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import { createServer, getCACertificates, setDefaultCACertificates } from "node:tls";
import { changeFolder, interruptedMove } from "../folder-server.ts";
import { folders } from "../index.ts";
import { createFolder } from "../organize.ts";
import { index, prepare } from "../sync.ts";

it("renames a Maildir tree over verified IMAPS; protects folders and reconciles a lost reply without replay", async (t) => {
	const root = await mkdtemp(join(tmpdir(), "mail-rename-"));
	const key = join(root, "key.pem"),
		cert = join(root, "cert.pem");
	t.after(() => rm(root, { recursive: true, force: true }));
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
	const previous = getCACertificates();
	t.after(() => setDefaultCACertificates(previous));
	const pem = await readFile(cert);
	setDefaultCACertificates([pem]);
	let paths = ["INBOX", "Trash", "Work", "Work.Receipts", "Books", "Boxes.Work"];
	const renames: string[][] = [];
	let mode: "ok" | "lost" | "refused" = "refused";
	let validity = 101;
	const server = createServer({ key: await readFile(key), cert: pem }, (socket) => {
		socket.setTimeout(4000, () => socket.destroy());
		const send = (line: string) => socket.write(`${line}\r\n`);
		const caps = "IMAP4rev1 NAMESPACE";
		send(`* OK [CAPABILITY ${caps}] ready`);
		let buf = "";
		socket.on("data", (chunk) => {
			buf += chunk.toString();
			while (buf.includes("\r\n")) {
				const n = buf.indexOf("\r\n");
				const [tag, cmd, ...args] = buf.slice(0, n).replaceAll('"', "").split(" ");
				buf = buf.slice(n + 2);
				switch (cmd) {
					case "CAPABILITY":
						send(`* CAPABILITY ${caps}`);
						break;
					case "LOGIN":
						assert.deepEqual(args, ["fixture", "mock-pass"]);
						break;
					case "NAMESPACE":
						send('* NAMESPACE (("" ".")) NIL NIL');
						break;
					case "LIST":
						for (const name of paths) send(`* LIST () "." "${name}"`);
						break;
					case "LSUB":
						break;
					case "STATUS":
						send(`* STATUS "${args[0]}" (UIDVALIDITY ${validity})`);
						break;
					case "RENAME": {
						renames.push(args);
						if (mode === "refused") {
							send(`${tag} NO private-server-reason`);
							continue;
						}
						const [from, to] = args;
						paths = paths.map((path) =>
							path === from || path.startsWith(`${from}.`) ? to + path.slice(from.length) : path,
						);
						if (mode === "lost") {
							socket.destroy();
							return;
						}
						break;
					}
					default:
						send(`${tag} BAD not supported`);
						continue;
				}
				send(`${tag} OK done`);
			}
		});
	});
	server.listen(0, "127.0.0.1");
	await once(server, "listening");
	t.after(() => {
		server.close();
	});
	const addr = server.address();
	assert.ok(addr && typeof addr === "object");
	await prepare(root, true);
	for (const n of ["Inbox", "Trash", "Work/Receipts", "Books", "Boxes/Work"]) await createFolder(root, n);
	const dir = join(root, "Maildir");
	await writeFile(
		join(dir, "Work/Receipts/new/test"),
		"From: A <a@example.org>\nSubject: Bill\nMessage-ID: <bill@example.org>\n\nHello\n",
	);
	const state = "FarUidValidity 101\nNearUidValidity 123\n";
	await writeFile(join(dir, "Work/.mbsyncstate"), state);
	await index(root);
	const config = {
		host: "localhost",
		port: addr.port,
		user: "fixture",
		token: "mock",
		minutes: 0,
		organize: { trashFolder: "Trash" },
	};
	const move = (from?: string, parent = "") =>
		changeFolder(
			root,
			config,
			Buffer.from("mock-pass"),
			AbortSignal.timeout(8000),
			from ? { from, parent } : undefined,
		);
	for (const f of ["Inbox", "Trash"]) await assert.rejects(move(f, "Books"), /protected/);
	await assert.rejects(move("Work", "Work/Receipts"), /itself/);
	await assert.rejects(move("Work", "Boxes"), /already exists/);
	await assert.rejects(move("Work", "../x"), /reserved/);
	await assert.rejects(move("Books", "Work"), /Sync this folder/);
	validity = 102;
	await assert.rejects(move("Work", "Books"), /identity changed/);
	validity = 101;
	await assert.rejects(move("Work", "Books"), /server refused/);
	assert.equal(await interruptedMove(root), null);
	mode = "lost";
	await assert.rejects(move("Work", "Books"), /interrupted/);
	assert.deepEqual(await interruptedMove(root), { from: "Work", to: "Books/Work" });
	await assert.rejects(move("Work", "Trash"), /interrupted/);
	mode = "ok";
	assert.equal(await move(), "Books/Work");
	assert.equal(await interruptedMove(root), null);
	assert.equal(await readFile(join(dir, "Books/Work/.mbsyncstate"), "utf8"), state);
	await index(root);
	assert.deepEqual(
		(await folders(root)).filter((f) => f.total),
		[{ name: "Books/Work/Receipts", total: 1, unread: 1 }],
	);
	assert.equal(await move("Books/Work", "Trash"), "Trash/Work");
	assert.equal(await move("Trash/Work"), "Work");
	assert.deepEqual(renames, [
		["Work", "Books.Work"],
		["Work", "Books.Work"],
		["Books.Work", "Trash.Work"],
		["Trash.Work", "Work"],
	]);
});
