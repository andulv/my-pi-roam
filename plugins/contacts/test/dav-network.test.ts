import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { it } from "node:test";
import type { DavTarget } from "../contract.ts";
import { Directory } from "../database.ts";
import { dav } from "../dav.ts";
import { davAgent, publicAddress, targetFor } from "../dav-network.ts";
import { presets, presetUrl } from "../dav-presets.ts";
import { fixture, login } from "./dav-fixture.ts";

const api = (endpoint: DavTarget) => dav(login.user, Buffer.from(login.password), endpoint);
const domeneshop = { server: presets.domeneshop.server };
const custom: DavTarget = { server: "https://dav.example.org:8443/card/" };
it("accepts only HTTPS discovery URLs; Nextcloud is just a URL template", () => {
	for (const server of [
		"http://example.org/",
		"https://localhost/",
		"https://web.local/",
		"https://foo.internal/",
		"https://127.0.0.1/",
		"https://0x7f000001/",
		"https://[::1]",
		"https://user:secret@example.org/",
		"https://example.org/?pass=test",
		"https://example.org/#secret",
		"https://example.org\\@evil.test/",
		"https://example.org/\n",
	])
		assert.throws(() => api({ server }), /public HTTPS/);

	assert.deepEqual(api(custom).target, custom);
	const server = presetUrl("nextcloud", "https://Cloud.example.org/subfolder/");
	assert.equal(server, "https://cloud.example.org/subfolder/remote.php/dav/");
	assert.equal(presetUrl("nextcloud", server), server);
	assert.deepEqual(targetFor({ server }), { server });
	assert.equal(
		targetFor({ server: "https://cloud.example.org/subfolder/" }).server,
		"https://cloud.example.org/subfolder/",
	);
});
it("filters socket addresses, including mapped, link-local, private and platform ranges", async () => {
	for (const address of [
		"127.0.0.1",
		"0.0.0.0",
		"10.0.0.4",
		"169.254.169.254",
		"168.63.129.16",
		"100.64.0.1",
		"192.168.0.3",
		"172.16.2.9",
		"224.0.0.1",
		"::1",
		"::ffff:127.0.0.1",
		"64:ff9b::a00:1",
		"fe80::1",
		"fd00::1",
		"2001:db8::1",
		"2::1",
	])
		assert.equal(publicAddress(address), false, address);
	for (const address of ["1.1.1.1", "2606:4700:4700::1111"]) assert.equal(publicAddress(address), true);
	// Exercise Node fetch's real dispatcher, without ever connecting to a socket.
	const options = { dispatcher: davAgent, signal: AbortSignal.timeout(3000) };
	await assert.rejects(fetch("https://localhost/", options), {
		cause: new Error("CardDAV requires public addresses"),
	});
});
it("limits redirects and rejects HTTP, credentials and non-public discovery destinations before sending auth", async (t) => {
	const { config, calls } = fixture(t);
	config.origin = new URL(custom.server).origin;
	for (const url of [
		"https://user@other.example.org/",
		"https://dav.local/card/",
		"http://dav.example.org:8443/",
		"https://169.254.169.254/",
		"https://[::1]/",
		"https://0x7f000001/",
		"//localhost/",
	]) {
		config.redirects.set("/card/", url);
		calls.length = 0;
		await assert.rejects(api(custom).discover(), /not forwarded/);
		assert.equal(calls.length, 1);
	}
	config.redirects.set("/card/", "/card/");
	calls.length = 0;
	await assert.rejects(api(custom).discover(), /Incomplete/);
	assert.equal(calls.length, 4);
	config.redirects.set("/card/", "/dav/");
	config.base = "/dav/";
	config.principal = "../principal/";
	await assert.rejects(api(custom).discover(), /Incomplete/);
	config.principal = "/principals/lab/";
	assert.equal((await api(custom).discover()).length, 2);
});
it("follows cross-host discovery redirects and resolves relative results on the destination host", async (t) => {
	const { config } = fixture(t);
	config.origin = new URL(custom.server).origin;
	config.shard = "https://directory.example.org";
	config.base = "/dav/";
	config.redirects.set("/card/", `${config.shard}${config.base}`);
	const client = api(custom);
	const [book] = await client.discover();
	assert.equal(book?.url, `${config.shard}/books/people/`);
	const { entries } = await client.snapshot(book!.id, []);
	assert.equal(entries.length, 2);
	const edited = await client.save(book!, entries[0]!, { ...entries[0]!.fields, company: "Lab" });
	await client.remove(book!, edited);
});
it("follows an iCloud discovery link without a preset", async (t) => {
	const { config } = fixture(t);
	config.origin = "https://contacts.icloud.com";
	config.shard = "https://p42-contacts.icloud.com";
	config.principal = `${config.shard}/principals/lab/`;
	const client = api({ server: presets.icloud.server });
	const [book] = await client.discover();
	assert.equal(book?.url, `${config.shard}/books/people/`);
	assert.equal((await client.snapshot(book!.id, [])).entries.length, 2);
});
for (const server of [
	custom.server,
	presets.fastmail.server,
	presets.icloud.server,
	presets.domeneshop.server,
	presetUrl("nextcloud", "https://next.example.org/cloud"),
]) {
	it(`discovers, syncs, edits and deletes using only the URL ${server}`, async (t) => {
		const { config, calls } = fixture(t);
		const client = api({ server });
		const base = new URL(client.target.server);
		config.origin = base.origin;
		config.base = base.pathname;
		const [book] = await client.discover();
		assert.equal(calls[0], `PROPFIND ${base.pathname}`);
		const first = await client.snapshot(book!.id, []);
		const item = first.entries[0]!;
		const edited = await client.save(book!, item, { ...item.fields, company: "Lab" });
		assert.equal(edited.fields.company, "Lab");
		await client.remove(book!, edited);
		assert.equal((await client.snapshot(book!.id, [])).entries.length, 1);
	});
}
it("keeps the original v3 Domeneshop collection, secret reference, source and pending setup", async (t) => {
	const root = await mkdtemp(join(tmpdir(), "dav-v3-"));
	t.after(() => rm(root, { recursive: true, force: true }));
	const { config } = fixture(t);
	const discovered = (await api(domeneshop).discover())[0]!;
	const id = createHash("sha256")
		.update(JSON.stringify([login.user, new URL(config.principal, domeneshop.server).href, discovered.url]))
		.digest("hex");
	const book = { ...discovered, id };
	for (const pending of [false, true]) {
		const file = join(root, `${pending}.sqlite`);
		const initial = new Directory(file);
		const { source } = initial.info();
		initial.close();
		const raw = new DatabaseSync(file);
		raw.exec(
			`ALTER TABLE info DROP COLUMN setup;ALTER TABLE info ADD COLUMN setup TEXT NOT NULL DEFAULT '' CHECK(setup IN ('','google','outlook','domeneshop'));PRAGMA user_version=3;`,
		);
		raw.prepare("UPDATE info SET account=?,setup=?").run(
			pending ? null : JSON.stringify({ provider: "domeneshop", email: login.user, token: "vault-ref", book }),
			pending ? "domeneshop" : "",
		);
		raw.close();
		const db = new Directory(file);
		try {
			const result = db.info(source);
			if (pending) assert.equal(result.setup, "carddav");
			else {
				const account = result.account;
				assert.ok(account?.provider === "carddav");
				assert.deepEqual(db.status().dav, domeneshop);
				assert.equal(account.token, "vault-ref");
				assert.equal((await api(account.dav).discover(account))[0]?.id, id);
			}
		} finally {
			db.close();
		}
	}
});

it("tries the standard discovery path for a bare server root and never retries failed authentication", async (t) => {
	const { config, calls } = fixture(t);
	config.origin = "https://contacts.example.org";
	config.base = "/dav/";
	config.redirects.set("/.well-known/carddav", config.base);
	const client = api({ server: config.origin });
	assert.equal((await client.discover()).length, 2);
	assert.deepEqual(calls.slice(0, 3), ["PROPFIND /", "PROPFIND /.well-known/carddav", "PROPFIND /dav/"]);
	calls.length = 0;
	config.password = "rotated";
	await assert.rejects(client.discover(), /rejected/);
	assert.equal(calls.length, 1);
});

it("recognizes existing v4 books without requiring the old preset during refresh or reconnect", async (t) => {
	const { config } = fixture(t);
	config.origin = new URL(custom.server).origin;
	config.base = "/card/";
	for (const preset of ["nextcloud", "custom"] as const) {
		const client = api(custom);
		const book = (await client.discover())[0]!;
		const id = createHash("sha256")
			.update(
				JSON.stringify([
					login.user,
					new URL(config.principal, custom.server).href,
					book.url,
					preset,
					custom.server,
				]),
			)
			.digest("hex");
		const account = {
			provider: "carddav" as const,
			email: login.user,
			token: "vault-ref",
			book: { ...book, id, cursor: "" },
			dav: { ...custom, preset },
		};
		const [found] = await client.discover(account);
		assert.equal(found?.id, id);
		const refreshed = await client.snapshot(id, [], account);
		assert.equal(refreshed.entries.length, 2);
		assert.equal(refreshed.book.id, id);
	}
});
