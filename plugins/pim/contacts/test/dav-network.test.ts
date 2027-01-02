import assert from "node:assert/strict";
import { it } from "node:test";
import type { DavTarget } from "../contract.ts";
import { dav } from "../dav.ts";
import { davAgent, publicAddress, targetFor } from "../dav-network.ts";
import { presets, presetUrl } from "../dav-presets.ts";
import { fixture, login } from "./dav-fixture.ts";

const api = (endpoint: DavTarget) => dav(login.user, Buffer.from(login.password), endpoint);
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
