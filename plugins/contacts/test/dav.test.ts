import assert from "node:assert/strict";
import { it } from "node:test";
import { type DavAccount, dav } from "../dav.ts";
import { presets } from "../dav-presets.ts";
import { child, href } from "../dav-transport.ts";
import { fixture, login } from "./dav-fixture.ts";

const domeneshop = { server: presets.domeneshop.server };
const client = () => dav(login.user, Buffer.from(login.password), domeneshop);
it("checks discovery URLs and confines all member operations to the selected collection", async (t) => {
	const { config, calls } = fixture(t);
	const root = domeneshop.server;
	for (const link of [
		"http://carddav.domeneshop.no/",
		"https://localhost/",
		"//127.0.0.1/",
		"/book/%2e%2e/",
		"/book/x%2fy",
		"/book/x%252fy",
		"/book/?a=b",
		"https://me@carddav.domeneshop.no/",
	])
		assert.throws(() => href(link, root));
	for (const link of ["/book/", "/book/a/b", "/book2/a", "/other/a", "https://dav.example.org/book/a"])
		assert.throws(() => child(link, `${root}book/`));
	assert.equal(href("/test%40example.com/", root), href("/test@example.com/", root));
	config.principal = "https://127.0.0.1/";
	await assert.rejects(client().discover(), /not forwarded/);
	assert.equal(calls.length, 1);
});
it("batches and validates a complete inventory, tracks deltas, preserves unchanged entries and recovers an expired cursor", async (t) => {
	const { calls, config, seed, remove } = fixture(t);
	const api = client();
	const [book] = await api.discover();
	for (let n = 0; n < 50; n++) seed(`test${n}`, `Example ${n}`);
	const first = await api.snapshot(book!.id, []);
	assert.equal(first.entries.length, 52);
	assert.equal(calls.filter((c) => c.startsWith("REPORT")).length, 2);
	const account: DavAccount = {
		provider: "carddav",
		dav: domeneshop,
		book: first.book,
		token: "fixture",
		email: login.user,
	};
	remove("/books/people/two.vcf");
	seed("one", "Edited");
	config.partial = true;
	await assert.rejects(api.snapshot(book!.id, first.entries, account), /Incomplete/);
	config.partial = false;
	const second = await api.snapshot(book!.id, first.entries, account);
	assert.equal(second.entries.length, 51);
	assert.equal(second.entries[0]?.fields.given, "Edited");
	assert.ok(second.entries.includes(first.entries[5]!));
	assert.notEqual(second.book.cursor, first.book.cursor);
	config.invalid = true;
	const fallback = await api.snapshot(book!.id, first.entries, account);
	assert.deepEqual(fallback, second);
	config.sync = false;
	config.empty = true;
	await assert.rejects(api.snapshot(book!.id, second.entries, { ...account, book: second.book }), /empty/);
	config.empty = false;
	calls.length = 0;
	const full = await api.snapshot(book!.id, second.entries, { ...account, book: second.book });
	assert.deepEqual(full.entries, second.entries);
	assert.equal(
		calls.some((c) => c.startsWith("REPORT")),
		false,
	);
});
it("uses UID and version preflight and conditional writes; refuses a race, a reused path and a read-only book", async (t) => {
	const { config, seed, set, cards } = fixture(t);
	const api = client(),
		[book, team] = await api.discover();
	const { entries } = await api.snapshot(book!.id, []);
	const before = entries[0]!;
	const updated = await api.save(book!, before, { ...before.fields, notes: "updated" });
	assert.match(cards.get("/books/people/one.vcf")!.data, /X-EXTRA:keep-me/);
	assert.notEqual(updated.version, before.version);
	await assert.rejects(api.remove(book!, before), /changed/);
	config.failWrite = true;
	await assert.rejects(api.save(book!, updated, before.fields), /changed/);
	await assert.rejects(api.remove(book!, updated), /changed/);
	config.failWrite = false;
	await assert.rejects(api.save(team!, null, before.fields), /read-only/);
	await assert.rejects(api.remove(team!, updated), /read-only/);
	seed("one", "other");
	const path = "/books/people/one.vcf";
	set(path, cards.get(path)!.data.replace("UID:one", "UID:different"));
	const mismatched = { ...updated, version: `"${cards.get(path)!.version}"` };
	await assert.rejects(api.remove(book!, mismatched), /changed/);
});
