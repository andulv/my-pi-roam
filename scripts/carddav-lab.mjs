// Reproducible experiment, not a production adapter. See plugins/contacts/CARDDAV.md.
// Only a disposable loopback Radicale instance; never touches Pi or a configured account.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as sleep } from "node:timers/promises";
import ICAL from "ical.js";
import * as dav from "tsdav";

// Pick an unused loopback port instead of connecting to someone's existing DAV service.
const listener = createServer();
listener.listen(0, "127.0.0.1");
await once(listener, "listening");
const root = `http://127.0.0.1:${listener.address().port}/`;
listener.close();
await once(listener, "close");
const dir = await mkdtemp(join(tmpdir(), "carddav-lab-"));
const password = randomUUID();
const users = join(dir, "users");
const db = new DatabaseSync(":memory:");
const calls = [];
const options = {
	fetch: async (url, init) => {
		assert.equal(new URL(url).origin, new URL(root).origin);
		const headers = new Headers(init.headers);
		headers.set("Authorization", `Basic ${Buffer.from(`lab:${password}`).toString("base64")}`);
		if (init.method === "PUT" || init.method === "DELETE") {
			if (headers.has("If-Match")) assert.match(headers.get("If-Match"), /^".+"$/);
			else {
				assert.equal(init.method, "PUT");
				assert.equal(headers.get("If-None-Match"), "*");
			}
		}
		const r = await fetch(url, {
			...init,
			headers,
			redirect: "error",
			signal: AbortSignal.timeout(6000),
		});
		calls.push(`${init.method} ${r.status}`);
		return r;
	},
};

async function setup(server) {
	for (let i = 0; i < 100; i++) {
		if (server.exitCode !== null) throw new Error("Local test server exited. Check the Radicale installation.");
		await sleep(80);
		try {
			const r = await options.fetch(`${root}lab/`, {
				method: "PROPFIND",
				headers: { Depth: "0" },
			});
			assert.equal(r.status, 207);
			await r.body.cancel();
			break;
		} catch (e) {
			if (e.cause?.code !== "ECONNREFUSED" || i === 99) throw e;
		}
	}
	const r = await options.fetch(`${root}lab/book/`, {
		method: "MKCOL",
		headers: { "content-type": "application/xml" },
		body: `<d:mkcol xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:carddav"><d:set><d:prop>
 <d:resourcetype><d:collection/><c:addressbook/></d:resourcetype>
 <d:displayname>Example book</d:displayname></d:prop></d:set></d:mkcol>`,
	});
	assert.equal(r.status, 201);
}
db.exec(
	"CREATE TABLE card(href TEXT PRIMARY KEY, etag TEXT NOT NULL, card TEXT NOT NULL, star INTEGER DEFAULT 0); CREATE TABLE cursor(token TEXT); INSERT INTO cursor VALUES (NULL);",
);
const cursor = () => db.prepare("SELECT token FROM cursor").get().token;
const contact = () => db.prepare("SELECT * FROM card").get();
function commit(result, fail = false) {
	db.exec("BEGIN");
	try {
		const { created, updated, deleted } = result.objects;
		for (const c of [...created, ...updated])
			db.prepare(
				"INSERT INTO card(href,etag,card) VALUES(?,?,?) ON CONFLICT(href) DO UPDATE SET etag=excluded.etag,card=excluded.card",
			).run(c.url, c.etag, c.data);
		for (const c of deleted) db.prepare("DELETE FROM card WHERE href=?").run(c.url);
		if (fail) throw new Error("interrupted");
		db.prepare("UPDATE cursor SET token=?").run(result.syncToken);
		db.exec("COMMIT");
	} catch (e) {
		db.exec("ROLLBACK");
		throw e;
	}
}
async function exercise() {
	const account = await dav.createAccount({
		account: { serverUrl: root, rootUrl: root, accountType: "carddav" },
		loadCollections: true,
		...options,
	});
	const addressBook = account.addressBooks.find((b) => b.displayName === "Example book");
	assert.ok(addressBook.syncToken && addressBook.reports.includes("syncCollection"));
	const uid = randomUUID(),
		filename = `${uid}.vcf`;
	const sample = [
		"BEGIN:VCARD",
		"VERSION:3.0",
		`UID:${uid}`,
		"FN:Lab Example",
		"N:Example;Lab;;;",
		"EMAIL;TYPE=HOME:sample@example.invalid",
		"X-LAB:retained",
		"NOTE:First",
		"END:VCARD",
		"",
	].join("\r\n");
	const create = () => dav.createVCard({ addressBook, vCardString: sample, filename, ...options });
	assert.equal((await create()).status, 201);
	assert.equal((await create()).status, 412);
	// This disposable collection starts empty and holds exactly one card.
	const book = {
		...addressBook,
		objectMultiGet: dav.addressBookMultiGet,
		objects: [],
	};
	async function delta(kind, expected) {
		const result = await dav.smartCollectionSyncDetailed({
			account,
			collection: book,
			...options,
		});
		assert.equal(result.objects[kind].length, expected);
		assert.equal(Object.values(result.objects).flat().length, expected);
		assert.ok(result.syncToken);
		const before = cursor(),
			prev = contact();
		assert.throws(() => commit(result, true), /interrupted/);
		assert.equal(cursor(), before);
		assert.deepEqual(contact(), prev);
		commit(result);
		if (kind === "created") db.exec("UPDATE card SET star=1");
		if (kind === "deleted") assert.equal(contact(), undefined);
		else {
			assert.equal(contact().star, 1);
			if (expected) assert.equal(contact().etag, result.objects[kind][0].etag);
		}
		book.syncToken = cursor();
		if (expected) book.objects = kind === "deleted" ? [] : result.objects[kind];
		console.log("delta:", kind, expected);
	}
	await delta("created", 1);
	await delta("updated", 0);
	// Rejecting the token should trigger a full listing, not an empty replacement.
	book.syncToken = "urn:expired-token";
	const n = calls.length;
	await delta("updated", 0);
	assert.deepEqual(calls.slice(n, n + 2), ["REPORT 403", "REPORT 207"]);
	const old = book.objects[0];
	assert.ok(old.etag && old.data.includes(uid));
	const component = new ICAL.Component(ICAL.parse(old.data));
	component.updatePropertyWithValue("note", "Edited ÆØÅ");
	const changed = { ...old, data: `${component.toString()}\r\n` };
	const put = () => dav.updateVCard({ vCard: changed, ...options });
	assert.ok((await put()).ok);
	assert.equal((await put()).status, 412);
	assert.equal((await dav.deleteVCard({ vCard: old, ...options })).status, 412);
	await delta("updated", 1);
	const [fresh] = await dav.fetchVCards({ addressBook, ...options });
	assert.equal(fresh.etag, book.objects[0].etag);
	assert.notEqual(fresh.etag, old.etag);
	assert.match(fresh.data, /X-LAB:retained/);
	assert.match(fresh.data, /NOTE:Edited ÆØÅ/);
	assert.match(fresh.data, /TYPE=HOME/i);
	assert.ok([200, 204].includes((await dav.deleteVCard({ vCard: fresh, ...options })).status));
	await delta("deleted", 1);
	assert.deepEqual(await dav.fetchVCards({ addressBook, ...options }), []);
	console.log(calls.join(", "));
}
try {
	await writeFile(users, `lab:${password}\n`, { mode: 0o600 });
	const server = spawn(
		"python3",
		[
			"-m",
			"radicale",
			"--config",
			"",
			"--logging-level",
			"error",
			"--hosts",
			new URL(root).host,
			"--auth-type",
			"htpasswd",
			"--auth-htpasswd-filename",
			users,
			"--auth-htpasswd-encryption",
			"plain",
			"--storage-filesystem-folder",
			join(dir, "store"),
		],
		{ stdio: "inherit" },
	);
	const closed = once(server, "close");
	try {
		await setup(server);
		await exercise();
	} finally {
		server.kill();
		await closed;
	}
} finally {
	db.close();
	await rm(dir, { recursive: true, force: true });
}
