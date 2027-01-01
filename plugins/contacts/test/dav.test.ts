import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { it } from "node:test";
import { BACKGROUND_CONTEXT as ctx, until, Workspace } from "@earendil-works/pi-roam/v1";
import { FileVaultKind } from "@earendil-works/pi-roam/v1/secrets";
import { OneThing } from "@earendil-works/pi-roam/v1/server";
import { owner, person, testServer, thingsStore, within } from "@earendil-works/pi-roam/v1/testing";
import { Book, BookDraft } from "../contract.ts";
import { type DavAccount, dav } from "../dav.ts";
import { presets } from "../dav-presets.ts";
import { child, href } from "../dav-transport.ts";
import { blank } from "../model.ts";
import { fixture, login } from "./dav-fixture.ts";
import { stage } from "./stage.ts";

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

it("discovers before Make, adopts once, syncs and converts to local via the actual Contacts server", async (t) => {
	const plugins = await stage(t);
	const server = await testServer({ plugins: [plugins[2]!] }, ctx);
	t.after(() => server.close(ctx));
	const store = await thingsStore(server.host, ctx);
	const workspace = store.pi;
	const admin = await owner(server, ctx);
	const caller = await server.client(admin, ctx);
	const place = caller.hold(Workspace, { workspace }, ctx);
	await until(place.state, () => !!place.makeThing, within("make", ctx));
	await server.host.root(
		async (c) => until((await c.get(OneThing, { kind: FileVaultKind.name })).thing, Boolean, within("vault", c)),
		ctx,
	);
	const draft = caller.hold(BookDraft, { workspace }, ctx);
	await until(draft.state, () => !!draft.testCardDav, within("draft", ctx));
	const { config, seed, cards, remove, calls } = fixture(t);
	const request = { ...login, dav: domeneshop };
	const wrong = await draft.testCardDav!({ ...request, password: "bad" }, ctx);
	assert.match(wrong.error, /rejected/);
	assert.equal(wrong.attempt, undefined);
	assert.doesNotMatch(wrong.error, /fixture/);
	const test = await draft.testCardDav!(request, ctx);
	assert.equal(test.error, "");
	assert.deepEqual(
		test.books.map((b) => [b.name, b.readOnly]),
		[
			["Personal", false],
			["Team", true],
		],
	);
	assert.equal(JSON.stringify(test).includes("/books/"), false);
	assert.equal(
		calls.every((s) => s.startsWith("PROPFIND")),
		true,
	);
	assert.doesNotMatch(JSON.stringify(test), /fixture/);
	const make = (input: object) =>
		place.makeThing!({ kind: Book.name, name: "Work", input: { provider: "carddav", ...input } }, ctx);
	const book = test.books[0]!.id;
	await assert.rejects(make({}));
	await assert.rejects(make({ attempt: test.attempt, book: "https://evil.invalid" }));
	const cancelled = await draft.testCardDav!(request, ctx);
	await draft.forget!({ attempt: cancelled.attempt! }, ctx);
	await assert.rejects(make({ attempt: cancelled.attempt, book }));
	const failed = await draft.testCardDav!(request, ctx);
	config.partial = true;
	await assert.rejects(make({ attempt: failed.attempt, book }));
	config.partial = false;
	const freshTest = await draft.testCardDav!(request, ctx);
	const selected = { attempt: freshTest.attempt, book };
	const { thing } = await make(selected);
	await assert.rejects(make(selected));
	const ref = caller.hold(Book.contract, { workspace, thing }, ctx);
	await until(ref.state, () => !!ref.testDav, within("book", ctx));
	const query = { filter: "all", sort: "given", offset: 0, query: "", group: "" } as const;
	const list = () => ref.list!(query, ctx);
	const page = await list(),
		{ source } = page;
	assert.equal(page.setup, "");
	assert.equal(page.provider, "carddav");
	assert.deepEqual(page.dav, domeneshop);
	assert.equal(page.bookName, "Personal");

	assert.equal(page.total, 2);
	const viewer = await person(server, { name: "Reader", in: [workspace], role: "viewer" }, ctx);
	await store.setRole(
		{
			workspace,
			thing,
			party: { kind: "person", person: viewer.person },
			role: "viewer",
			source: { kind: "manual" },
			by: { kind: "person", person: admin.person },
		},
		ctx,
	);
	const other = (await server.client(viewer, ctx)).hold(Book.contract, { thing, workspace }, ctx);
	await until(other.state, () => !!other.accountStatus, within("read", ctx));
	assert.equal((await other.accountStatus!({}, ctx)).email, "");
	assert.equal(other.testDav, undefined);
	assert.equal(other.updatePassword, undefined);
	assert.equal(other.convertLocal, undefined);
	assert.equal(other.connectDav, undefined);
	assert.equal(other.testCardDav, undefined);
	assert.equal(other.connectCardDav, undefined);
	assert.equal((await other.accountStatus!({}, ctx)).dav, undefined);
	assert.equal((await other.list!({ filter: "all", sort: "given", offset: 0, query: "", group: "" }, ctx)).email, "");
	const reconnect = { ...login, source };
	assert.equal((await ref.testDav!(reconnect, ctx)).books.length, 1);
	assert.ok((await ref.connectDav!({ ...reconnect, book: test.books[1]!.id }, ctx)).error);
	assert.ok((await ref.connectDav!({ ...reconnect, book, password: "bad" }, ctx)).error);
	const star = { ...page.cards[0]!, favorite: true };
	assert.equal((await ref.save!({ source, card: star }, ctx)).error, "");
	seed("one", "Ada");
	remove("/books/people/two.vcf");
	config.partial = true;
	assert.match((await ref.refresh!({ source }, ctx)).error, /Incomplete/);
	assert.equal((await list()).total, 2);
	config.partial = false;
	assert.equal((await ref.refresh!({ source }, ctx)).error, "");
	const changed = await list();
	assert.equal(changed.total, 1);
	assert.equal(changed.cards[0]?.favorite, true);
	assert.equal(changed.cards[0]?.fields.given, "Ada");
	const current = changed.cards[0]!;
	const edit = await ref.save!({ source, card: { ...current, fields: { ...current.fields, company: "Fjord" } } }, ctx);
	assert.equal(edit.error, "");
	assert.match(cards.get("/books/people/one.vcf")!.data, /ORG:Fjord/);
	assert.match(cards.get("/books/people/one.vcf")!.data, /X-EXTRA:keep-me/);
	const card = blank();
	card.fields.given = "New";
	const saved = await ref.save!({ source, card }, ctx);
	assert.equal(saved.error, "");
	const fresh = (await list()).cards.find((c) => c.id === saved.id)!;
	assert.equal((await ref.remove!({ source, id: fresh.id, revision: fresh.revision }, ctx)).error, "");
	config.password = "fixture-new";
	assert.match((await ref.refresh!({ source }, ctx)).error, /rejected/);
	assert.ok((await ref.updatePassword!({ source, password: "bad" }, ctx)).error);
	assert.equal((await ref.updatePassword!({ source, password: config.password }, ctx)).error, "");
	config.readonly = true;
	assert.equal((await ref.refresh!({ source }, ctx)).error, "");
	assert.equal((await list()).readOnly, true);
	assert.match((await ref.save!({ source, card }, ctx)).error, /read-only/);
	const disk = await readFile(join(server.dataDir, "server", "catherder.contacts", thing, "contacts.sqlite"));
	for (const secret of [config.password, login.password]) {
		assert.equal(disk.includes(secret), false);
		assert.equal(JSON.stringify(await list()).includes(secret), false);
	}
	assert.ok((await ref.disconnect!({ source }, ctx)).error);
	calls.length = 0;
	assert.equal((await ref.convertLocal!({ source }, ctx)).error, "");
	const local = await list();
	assert.equal(local.total, 1);
	assert.equal(local.provider, "local");
	assert.equal(local.email, "");
	assert.equal(local.dav, undefined);
	assert.equal(local.cards[0]!.favorite, true);
	assert.equal((await ref.save!({ source: local.source, card: local.cards[0]! }, ctx)).error, "");
	assert.ok((await ref.convertLocal!({ source: local.source }, ctx)).error);
	assert.ok((await ref.connectDav!({ ...reconnect, source: local.source, book }, ctx)).error);
	assert.equal(calls.length, 0);
	assert.equal(cards.size, 1);
	// A different account requires a new book.
	config.origin = "https://cloud.example.org";
	config.base = "/nc/remote.php/dav/";
	const input = {
		...login,
		password: config.password,

		dav: { server: config.origin + config.base },
	};
	const found = await draft.testCardDav!(input, ctx);
	assert.equal(found.error, "");
	assert.equal(found.books.length, 2);
	const second = await make({ book: found.books[0]!.id, attempt: found.attempt });
	const nextRef = caller.hold(Book.contract, { workspace, thing: second.thing }, ctx);
	await until(nextRef.state, () => !!nextRef.list, within("second book", ctx));
	const next = await nextRef.list!(query, ctx);
	assert.equal(next.provider, "carddav");
	assert.deepEqual(next.dav, input.dav);
	calls.length = 0;
	const edited = { ...input, source: next.source, dav: { ...input.dav, server: "https://other.example.org/" } };
	assert.match((await nextRef.testCardDav!(edited, ctx)).error, /unavailable/);
	assert.match((await nextRef.connectCardDav!({ ...edited, book: found.books[0]!.id }, ctx)).error, /unavailable/);
	assert.match((await nextRef.testDav!({ ...login, source: next.source }, ctx)).error, /unavailable/);
	assert.equal(calls.length, 0);
	seed("external", "Helena");
	assert.equal((await nextRef.refresh!({ source: next.source }, ctx)).error, "");
	assert.equal((await nextRef.list!(query, ctx)).total, 2);
});
