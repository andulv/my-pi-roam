import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { it } from "node:test";
import type { Account } from "../auth.ts";
import { destroy, open, Schedule } from "../database.ts";
import { lanes, navigate, rangeOf, yearAround } from "../layout.ts";
import { blank, CalendarError, check, type Fields, inDay } from "../model.ts";
import { lastDay, occurrences } from "../recurrence.ts";

const all = { query: "", from: "2026-01-01", to: "2027-01-01", zone: "UTC" };
const sample: Fields = {
	...blank("2026-03-22", "Europe/Copenhagen"),
	title: "Café",
	notes: "résumé",
	location: "Dock 3",
};
const input = { id: "", revision: "", fields: sample };
it("persists per calendar, indexes folded terms, exports and imports atomically", async (t) => {
	const base = await mkdtemp(join(tmpdir(), "schedule-"));
	t.after(() => rm(base, { recursive: true, force: true }));
	const first = open(base, "one");
	first.save(input, null);
	first.close();
	const a = open(base, "one");
	const b = open(base, "two");
	assert.equal(a.list({ ...all, query: "cafe Dock resume" }).events.length, 1);
	assert.equal(b.count(), 0);
	assert.throws(() => a.mayConnect());
	assert.throws(() => a.disconnect());
	const content = a.exportEvents("");
	assert.equal(b.importEvents(content, "UTC"), 1);
	assert.throws(() =>
		b.importEvents(content.replace("END:VCALENDAR", "BEGIN:VEVENT\r\nEND:VEVENT\r\nEND:VCALENDAR"), "UTC"),
	);
	assert.equal(b.count(), 1);
	assert.deepEqual(b.list(all).events[0]?.fields, sample);
	a.close();
	b.close();
	destroy(base, "one");
	const c = open(base, "one"),
		d = open(base, "two");
	assert.equal(c.count(), 0);
	assert.equal(d.count(), 1);
	c.close();
	d.close();
});
it("manual snapshots are atomic, retain untouched revisions and lock meetings", () => {
	const db = new Schedule(":memory:");
	const account = { provider: "google", email: "fixture@example.com" } as Account;
	const item = { id: "r1", version: "one", fields: sample, attendees: [], link: "", readonlyReason: "Meeting" };
	const before = db.info().source;
	db.replace(account, [item], all);
	assert.throws(() => db.info(before));
	const page = db.list(all);
	const first = page.events[0]!;
	assert.throws(() => db.current(first.id, first.revision), /Meeting/);
	assert.throws(() => db.importEvents("", "UTC"));
	assert.throws(() =>
		db.replace(
			account,
			[
				{ ...item, version: "v2" },
				{ ...item, fields: { ...sample, title: "" }, id: "r2" },
			],
			all,
		),
	);
	assert.deepEqual(db.list(all), page);
	db.replace(account, [item], all);
	assert.deepEqual(db.list(all).events, page.events);
	db.replace(account, [], all);
	assert.equal(db.list(all).events.length, 0);
	db.disconnect();
	assert.equal(db.list(all).provider, "local");
	db.close();
});
it("keeps weekly starts local across DST, skipping only missing local times", () => {
	const f = { ...sample, repeat: "weekly", until: "2026-04-05" } as const;
	assert.deepEqual(
		[...occurrences(f, all)].map((o) => o.start),
		["2026-03-22T08:00", "2026-03-29T07:00", "2026-04-05T07:00"],
	);
	const gap = { ...f, start: "2026-03-22T02:30", end: "2026-03-22T03:30" };
	assert.equal(lastDay(gap, 2), "2026-04-05");
	assert.equal([...occurrences(gap, all)].length, 2);
	assert.throws(() => check({ ...gap, start: "2026-03-29T02:30", end: "2026-03-29T03:30" }), /clocks/);
	assert.throws(() => check({ ...f, until: "" }), CalendarError);
	assert.throws(() => check({ ...f, zone: "nowhere" }), CalendarError);
});
it("observes inclusive repeat limits and exclusive day boundaries in very different zones", () => {
	const db = new Schedule(":memory:");
	const fields = {
		...sample,
		allDay: true,
		start: "2026-01-31",
		end: "2026-02-02",
		repeat: "monthly",
		until: "2026-03-31",
	} as const;
	db.save({ ...input, fields }, null);
	const entries = db.list({ ...all, zone: "Pacific/Auckland" }).events;
	assert.deepEqual(
		entries.map((e) => e.start),
		["2026-01-31", "2026-03-31"],
	);
	assert.ok(inDay(entries[0]!, "2026-02-01"));
	assert.ok(!inDay(entries[0]!, "2026-02-02"));
	assert.equal(db.list({ ...all, from: "2026-02-02", to: "2026-03-31" }).events.length, 0);
	assert.equal(lastDay({ ...fields, start: "2024-02-29", repeat: "yearly" }, 2), "2028-02-29");
	assert.equal(lastDay({ ...fields, repeat: "daily" }, 2), "2026-02-01");
	db.close();
});
it("selects only overlapping appointments and partitions real time conflicts", () => {
	const db = new Schedule(":memory:");
	for (const hour of ["09:00", "09:30", "10:00", "11:00"])
		db.save({ ...input, fields: { ...sample, ...blank("2026-04-01", "UTC", hour), title: "Appointment" } }, null);
	const events = db.list(all).events;
	assert.deepEqual(
		lanes(events, "2026-04-01").map((e) => [e.column, e.width]),
		[
			[0, 2],
			[1, 2],
			[0, 2],
			[0, 1],
		],
	);
	assert.equal(db.list({ ...all, from: "2026-03-31", to: "2026-04-01", zone: "Pacific/Honolulu" }).events.length, 2);
	assert.deepEqual(rangeOf("2026-03-01", "Month"), { from: "2026-02-23", to: "2026-04-06" });
	assert.deepEqual(yearAround("2026-03-01"), { from: "2025-09-01", to: "2026-09-01" });
	assert.equal(navigate("2024-01-31", "Month", 1), "2024-02-29");
	db.close();
});

it("keeps v1 data local and remembers unfinished setup across restarts", async (t) => {
	const base = await mkdtemp(join(tmpdir(), "setup-"));
	t.after(() => rm(base, { recursive: true, force: true }));
	const path = join(base, "existing.sqlite");
	const first = new Schedule(path);
	first.save(input, null);
	const { source } = first.info();
	first.close();
	const old = new DatabaseSync(path);
	old.exec("ALTER TABLE info DROP COLUMN setup; PRAGMA user_version=1");
	old.close();
	const current = new Schedule(path);
	try {
		assert.equal(current.info(source).setup, "");
		assert.equal(current.list(all).total, 1);
		assert.throws(() => current.prepare("google"));
	} finally {
		current.close();
	}
	const pending = open(base, "new");
	pending.prepare("google");
	pending.close();
	const resumed = open(base, "new");
	try {
		assert.equal(resumed.info().setup, "google");
		assert.throws(() => resumed.save(input, null), /setup/);
		resumed.chooseLocal();
		resumed.save(input, null);
		assert.equal(resumed.list(all).total, 1);
	} finally {
		resumed.close();
	}
});
