import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { it } from "node:test";
import type { Account } from "../auth.ts";
import { pageSize, type Query } from "../contract.ts";
import { Directory, destroy, open } from "../database.ts";
import { blank, webLink } from "../model.ts";
import { encode, parseCards } from "../vcard.ts";

const all: Query = { query: "", group: "", filter: "all", sort: "given", offset: 0 };
const outlook = { provider: "outlook", email: "owner@example.org", token: "reference" } as Account;
const sample = () => ({
	...blank(),
	favorite: true,
	groups: ["Accounts", "Work"],
	fields: {
		given: "André",
		family: "García",
		title: "Founder",
		company: "A;B, LLC",
		emails: ["test@example.org", "second@example.org"],
		phones: ["+1 (202) 555-0150", "123"],
		website: "https://example.org/a?b=c",
		address: "Street 1, 2nd floor\nHelsinki",
		notes: `Annual event; guest, speaker\n${"Aé,".repeat(40)}`,
	},
});
it("keeps separate SQLite files across reopens, removes only the retired book", async (t) => {
	const root = await mkdtemp(join(tmpdir(), "address-"));
	t.after(() => rm(root, { recursive: true, force: true }));
	for (const id of ["one", "two"]) {
		const db = open(root, id);
		db.save(sample(), null);
		db.close();
	}
	assert.throws(() => destroy(root, "../two"));
	destroy(root, "one");
	for (const id of ["one", "two"]) {
		const db = open(root, id);
		assert.equal(db.count(), id === "one" ? 0 : 1);
		db.close();
	}
});
it("vCard import/export roundtrips text, multiple numbers, folded lines, categories and favorite; rejects a bad batch", (t) => {
	const db = new Directory(":memory:");
	t.after(() => db.close());
	const first = sample();
	const encoded = encode(first);
	assert.match(encoded, /BEGIN:VCARD\r\nVERSION:4.0/);
	const draft = parseCards(encoded)[0];
	assert.deepEqual({ ...blank(), ...draft }, first);
	const legacy = "BEGIN:VCARD\nVERSION:3.0\nFN:Old name\nEMAIL:TEST@example.org\nEND:VCARD\n";
	assert.throws(() => db.importCards(encoded + legacy.replace("3.0", "2.1")));
	assert.equal(db.count(), 0);
	assert.equal(db.importCards(encoded + legacy), 2);
	assert.equal(parseCards(db.exportCards("")).length, 2);
	const { cards } = db.list({ ...all, filter: "duplicates" });
	assert.equal(cards.length, 2);
	assert.equal(db.list({ ...all, filter: "group", group: "Work" }).matches, 1);
	assert.equal(db.list({ ...all, query: "andre GARCIA 202555" }).matches, 1);
	assert.equal(db.list({ ...all, query: "' or 1=1 --" }).matches, 0);
	assert.throws(() => db.mayConnect());
	assert.throws(() => db.convertLocal());
	db.remove(cards[0]!.id, cards[0]!.revision);
	assert.equal(db.list({ ...all, filter: "duplicates" }).matches, 0);
});
it("finds a newly saved contact by ID beyond page one and clamps the page after deletions", (t) => {
	const db = new Directory(":memory:");
	t.after(() => db.close());
	for (let i = 0; i < pageSize; i++) db.save(sample(), null);
	const anchor = db.save({ ...sample(), fields: { ...sample().fields, given: "Zed" } }, null);
	const last = db.list({ ...all, anchor });
	assert.equal(last.offset, pageSize);
	assert.equal(last.cards[0]?.id, anchor);
	db.remove(anchor, last.cards[0]!.revision);
	assert.equal(db.list({ ...all, offset: pageSize }).offset, 0);
});
it("never connects an empty local book", (t) => {
	const db = new Directory(":memory:");
	t.after(() => db.close());
	assert.throws(() => db.mayConnect(), /local/);
	assert.throws(() => db.mayConnect("outlook"), /local/);
	assert.throws(() => db.replace(outlook, []), /local/);
	assert.throws(() => db.convertLocal(), /not connected/);
	const id = db.save(sample(), null);
	db.remove(id, db.list(all).cards[0]!.revision);
	assert.throws(() => db.prepare("outlook"));
});
it("keeps local annotations and rolls back incomplete refreshes", (t) => {
	const db = new Directory(":memory:");
	t.after(() => db.close());
	db.prepare("outlook");
	const info = db.info();
	const entry = { id: "provider-id", version: "1", fields: sample().fields };
	db.replace(outlook, [entry, { ...entry, id: "remove-me" }]);
	assert.throws(() => db.info(info.source), /changed/);
	const { source, cards } = db.list(all);
	const card = cards[0]!;
	db.save({ ...card, favorite: true, groups: ["Saved"] }, entry);
	assert.throws(() => db.importCards(encode(card)), /local/);
	assert.throws(() =>
		db.replace(outlook, [
			{ ...entry, version: "2" },
			{ ...entry, id: "invalid", fields: { ...entry.fields, title: "x".repeat(3000) } },
		]),
	);
	assert.equal(db.count(), 2);
	const next = { ...entry, version: "2", fields: { ...entry.fields, given: "Chris" } };
	db.replace(outlook, [next]);
	const view = db.list(all);
	assert.equal(view.cards.length, 1);
	assert.equal(view.cards[0]?.fields.given, "Chris");
	assert.deepEqual(view.cards[0]?.groups, ["Saved"]);
	assert.equal(view.cards[0]?.favorite, true);
	assert.equal(view.source, source);
});
it("converts the cached book in place, dropping remote state and invalidating stale drafts across reopens", async (t) => {
	const root = await mkdtemp(join(tmpdir(), "convert-"));
	t.after(() => rm(root, { recursive: true, force: true }));
	const path = join(root, "book.sqlite");
	const db = new Directory(path);
	db.prepare("carddav");
	const account: Account = {
		provider: "carddav",
		dav: { server: "https://dav.example.org/" },
		book: { id: "1", name: "Work", readOnly: true, url: "/work/", cursor: "sync", v4: true },
		email: "owner@example.org",
		token: "reference",
	};
	const entry = { id: "one", version: "etag", fields: sample().fields, readOnly: true };
	db.replace(account, [entry, { ...entry, id: "two", readOnly: false }]);
	const first = db.list(all).cards.find((card) => card.readOnly)!;
	db.save({ ...first, favorite: true, groups: ["Saved"] }, entry);
	const { source, cards } = db.list(all);
	db.convertLocal();
	db.close();
	const raw = new DatabaseSync(path);
	assert.equal(raw.prepare("SELECT id FROM people WHERE remote IS NOT NULL OR version IS NOT NULL").get(), undefined);
	raw.close();
	const local = new Directory(path);
	t.after(() => local.close());
	const page = local.list(all);
	assert.equal(page.provider, "local");
	assert.equal(page.readOnly, false);
	assert.deepEqual(local.info(), { source: page.source, setup: "", account: null, synced: "" });
	assert.throws(() => local.info(source), /changed/);
	assert.throws(() => local.replace(account, []), /local/);
	assert.throws(() => local.convertLocal(), /not connected/);
	assert.deepEqual(local.remoteSnapshot(), []);
	assert.equal(page.total, 2);
	for (const [i, { readOnly: _ignored, ...old }] of cards.entries()) {
		const card = page.cards[i]!;
		assert.deepEqual(card, { ...old, revision: card.revision });
		assert.throws(() => local.save(old, null), /changed/);
		assert.throws(() => local.remove(old.id, old.revision), /changed/);
		local.save(card, null);
	}
});
it("never makes non-web protocols or embedded credentials clickable", () => {
	for (const url of [
		"javascript:alert(1)",
		"data:text/html,test",
		"file:///tmp/foo",
		"https://www.example.org@evil.invalid",
	])
		assert.equal(webLink(url), undefined);
	assert.equal(webLink("example.org"), "https://example.org/");
});

it("keeps v1 data local and remembers unfinished setup across restarts", async (t) => {
	const base = await mkdtemp(join(tmpdir(), "setup-"));
	t.after(() => rm(base, { recursive: true, force: true }));
	const path = join(base, "existing.sqlite");
	const first = new Directory(path);
	first.save(sample(), null);
	const { source } = first.info();
	first.close();
	const old = new DatabaseSync(path);
	old.exec("ALTER TABLE info DROP COLUMN setup; PRAGMA user_version=1");
	old.close();
	const current = new Directory(path);
	try {
		assert.equal(current.info(source).setup, "");
		assert.equal(current.list(all).total, 1);
		assert.throws(() => current.prepare("google"));
	} finally {
		current.close();
	}
	const pending = open(base, "new");
	pending.prepare("google");
	assert.throws(() => pending.prepare("carddav"));
	pending.close();
	const resumed = open(base, "new");
	try {
		assert.equal(resumed.status().provider, "local");
		assert.equal(resumed.status().setup, "google");
		assert.throws(() => resumed.save(sample(), null), /setup/);
		assert.throws(() => resumed.convertLocal(), /not connected/);
		assert.throws(() => resumed.prepare("outlook"));
		assert.throws(() => resumed.mayConnect("outlook"), /provider/);
		assert.throws(() => resumed.replace(outlook, []), /provider/);
		resumed.mayConnect();
		resumed.mayConnect("google");
	} finally {
		resumed.close();
	}
});

it("upgrades v2 setup constraints without changing the source or pending provider", async (t) => {
	const root = await mkdtemp(join(tmpdir(), "dav-v2-"));
	t.after(() => rm(root, { recursive: true, force: true }));
	const path = join(root, "db.sqlite");
	const initial = new Directory(path);
	const { source } = initial.info();
	initial.close();
	const raw = new DatabaseSync(path);
	raw.exec(`ALTER TABLE info DROP COLUMN setup;
 ALTER TABLE info ADD COLUMN setup TEXT NOT NULL DEFAULT '' CHECK(setup IN ('','google','outlook'));
 UPDATE info SET setup='outlook'; PRAGMA user_version=2;`);
	raw.close();
	const db = new Directory(path);
	try {
		assert.equal(db.info(source).setup, "outlook");
		assert.throws(() => db.prepare("carddav"));
		db.replace(outlook, []);
	} finally {
		db.close();
	}
	const resumed = new Directory(path);
	try {
		assert.equal(resumed.status().setup, "");
		assert.equal(resumed.status().provider, "outlook");
		resumed.mayConnect("outlook");
		assert.throws(() => resumed.mayConnect("google"), /provider/);
		assert.throws(() => resumed.replace({ ...outlook, provider: "google" } as Account, []), /provider/);
		resumed.convertLocal();
		assert.throws(() => resumed.prepare("outlook"));
		assert.throws(() => resumed.mayConnect("outlook"), /local/);
	} finally {
		resumed.close();
	}
});
