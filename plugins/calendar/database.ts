import { mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { uuidv7 } from "@earendil-works/pi-roam/v1";
import type { Account } from "./auth.ts";
import type { Cloud, Page, Query, Window } from "./contract.ts";
import { encodeEvents, parseEvents } from "./ics.ts";
import { add, CalendarError, check, dayOf, type Fields, fold, type Item, validZone } from "./model.ts";
import type { Remote } from "./providers.ts";
import { occurrences, validateWindow } from "./recurrence.ts";

function directory(base: string, thing: string) {
	if (!/^[a-zA-Z0-9_-][a-zA-Z0-9_.-]*$/.test(thing)) throw new CalendarError("Invalid calendar ID.");
	return join(base, "server", "catherder.calendar", thing);
}
export function destroy(base: string, thing: string) {
	rmSync(directory(base, thing), { force: true, recursive: true });
}
export function open(base: string, thing: string) {
	const root = directory(base, thing);
	mkdirSync(root, { mode: 0o700, recursive: true });
	return new Schedule(join(root, "calendar.sqlite"));
}
type RecordOfEvent = { id: string; revision: string; fields: Fields; remote: Remote | null };
function record(row: Record<string, unknown>): RecordOfEvent {
	const fields: Fields = JSON.parse(String(row.fields));
	return {
		id: String(row.id),
		revision: String(row.revision),
		fields,
		remote: row.remote ? { ...JSON.parse(String(row.remote)), fields } : null,
	};
}
export class Schedule {
	private db: DatabaseSync;
	constructor(path: string) {
		const db = new DatabaseSync(path);
		this.db = db;
		try {
			db.exec("PRAGMA secure_delete=ON");
			const version = db.prepare("PRAGMA user_version").get()?.user_version;
			if (!version) {
				db.exec(`BEGIN;
 CREATE TABLE info (key INTEGER PRIMARY KEY CHECK(key=1),source TEXT NOT NULL,account TEXT,synced TEXT NOT NULL,first TEXT NOT NULL,after TEXT NOT NULL);
 CREATE TABLE events (id TEXT PRIMARY KEY, revision TEXT NOT NULL, first TEXT NOT NULL, last TEXT NOT NULL, fields TEXT NOT NULL, search TEXT NOT NULL, remoteId TEXT UNIQUE, remote TEXT);
 CREATE INDEX byDay ON events(first,last);
 PRAGMA user_version=1;`);
				db.prepare("INSERT INTO info VALUES (1,?,NULL,'','','')").run(uuidv7());
				db.exec("COMMIT");
			}
			// Old databases, even empty ones, have already completed setup.
			if (!version || version === 1) {
				db.exec(
					`BEGIN; ALTER TABLE info ADD COLUMN setup TEXT NOT NULL DEFAULT '' CHECK(setup IN ('','google','outlook')); PRAGMA user_version=2; COMMIT;`,
				);
			} else if (version !== 2) throw new CalendarError("Unsupported calendar database version.");
		} catch (e) {
			db.close();
			throw e;
		}
	}
	close() {
		this.db.close();
	}
	private write<T>(work: () => T) {
		this.db.exec("BEGIN IMMEDIATE");
		try {
			const result = work();
			this.db.exec("COMMIT");
			return result;
		} catch (e) {
			this.db.exec("ROLLBACK");
			throw e;
		}
	}
	prepare(provider: Cloud) {
		if (this.info().account || this.count()) throw new CalendarError("Cannot configure an existing calendar.");
		this.db.prepare("UPDATE info SET setup=?").run(provider);
	}
	chooseLocal() {
		if (!this.info().setup) throw new CalendarError("Setup is already complete.");
		this.db.prepare("UPDATE info SET setup='',source=?").run(uuidv7());
	}
	private requireReady() {
		if (this.info().setup) throw new CalendarError("Finish account setup before adding data.");
	}
	info(expected?: string) {
		const row = this.db.prepare("SELECT * FROM info").get();
		if (!row) throw new CalendarError("Missing calendar information.");
		const source = String(row.source);
		if (expected !== undefined && source !== expected)
			throw new CalendarError("The calendar account changed. Reopen it and try again.");
		return {
			source,
			setup: row.setup as Cloud | "",
			account: (row.account ? JSON.parse(String(row.account)) : null) as Account | null,
			synced: String(row.synced),
			from: String(row.first),
			to: String(row.after),
		};
	}
	count() {
		return Number(this.db.prepare("SELECT count(*) AS n FROM events").get()?.n);
	}
	mayConnect() {
		if (!this.info().account && this.count())
			throw new CalendarError("Connect an empty calendar. Local appointments are never uploaded automatically.");
	}
	list(query: Query): Page {
		validateWindow(query);
		const { account, ...status } = this.info();
		const terms = fold(query.query).split(/\s+/).filter(Boolean);
		const statement = this.db.prepare(
			`SELECT * FROM events WHERE first < ? AND last >= ? ${terms.map(() => "AND instr(search,?)>0").join(" ")} ORDER BY first,id`,
		);
		const events: Item[] = [];
		let truncated = false,
			size = 0;
		// Allow for converting between the stored time zone and the viewing zone before testing exact overlap.
		outer: for (const row of statement.iterate(add(query.to, 2), add(query.from, -2), ...terms)) {
			const { id, revision, fields, remote } = record(row);
			for (const slot of occurrences(fields, query)) {
				size += String(row.fields).length + String(row.remote).length;
				if (events.length >= 1500 || size > 2_000_000) {
					truncated = true;
					break outer;
				}
				events.push({
					id,
					revision,
					fields,
					...slot,
					readonlyReason: remote?.readonlyReason ?? "",
					link: remote?.link ?? "",
					attendees: remote?.attendees ?? [],
				});
			}
		}
		events.sort((a, b) => a.start.localeCompare(b.start) || a.fields.title.localeCompare(b.fields.title));
		return {
			...status,
			provider: account?.provider ?? "local",
			email: account?.email ?? "",
			total: this.count(),
			events,
			truncated,
		};
	}
	current(id: string, revision: string) {
		const row = this.db.prepare("SELECT * FROM events WHERE id=?").get(id);
		if (!row || row.revision !== revision)
			throw new CalendarError("This appointment changed. Reopen it before editing.");
		const entry = record(row);
		if (entry.remote?.readonlyReason) throw new CalendarError(entry.remote.readonlyReason);
		return entry;
	}
	private put(id: string, fields: Fields, remote: Remote | null) {
		check(fields);
		const { fields: _fields, ...meta } = remote ?? { fields };
		const search = fold([fields.title, fields.location, fields.notes, ...(remote?.attendees ?? [])].join("\n"));
		const last = fields.until ? add(fields.until, 32) : dayOf(fields.end);
		this.db
			.prepare(
				`INSERT INTO events VALUES (?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET revision=excluded.revision,first=excluded.first,last=excluded.last,fields=excluded.fields,search=excluded.search,remoteId=excluded.remoteId,remote=excluded.remote`,
			)
			.run(
				id,
				uuidv7(),
				dayOf(fields.start),
				last,
				JSON.stringify(fields),
				search,
				remote?.id ?? null,
				remote ? JSON.stringify(meta) : null,
			);
	}
	save(input: { id: string; revision: string; fields: Fields }, remote: Remote | null) {
		this.requireReady();
		const id = input.id || uuidv7();
		this.write(() => {
			if (input.id) this.current(input.id, input.revision);
			this.put(id, remote?.fields ?? input.fields, remote);
		});
		return id;
	}
	remove(id: string, revision: string) {
		this.write(() => {
			this.current(id, revision);
			this.db.prepare("DELETE FROM events WHERE id=?").run(id);
		});
	}
	// Provider calendars cache one complete time window. Commit only once all pages have arrived.
	replace(account: Account, entries: Remote[], range: Window) {
		this.mayConnect();
		validateWindow(range);
		const old = this.info();
		this.write(() => {
			this.db.exec("CREATE TEMP TABLE incoming (remoteId TEXT PRIMARY KEY)");
			const seen = this.db.prepare("INSERT INTO incoming VALUES (?)");
			const existing = this.db.prepare("SELECT * FROM events WHERE remoteId=?");
			for (const item of entries) {
				seen.run(item.id);
				const row = existing.get(item.id);
				if (row && record(row).remote?.version === item.version) continue;
				this.put(row ? String(row.id) : uuidv7(), item.fields, item);
			}
			this.db.exec("DELETE FROM events WHERE remoteId NOT IN (SELECT remoteId FROM incoming); DROP TABLE incoming");
			this.db
				.prepare("UPDATE info SET setup='',source=?,account=?,synced=?,first=?,after=?")
				.run(
					old.account ? old.source : uuidv7(),
					JSON.stringify(account),
					new Date().toISOString(),
					range.from,
					range.to,
				);
		});
	}
	disconnect() {
		if (!this.info().account) throw new CalendarError("This is a local calendar.");
		this.write(() => {
			this.db.exec("DELETE FROM events");
			this.db.prepare("UPDATE info SET source=?,account=NULL,synced='',first='',after=''").run(uuidv7());
		});
	}
	importEvents(content: string, zone: string) {
		this.requireReady();
		if (this.info().account) throw new CalendarError("Import into a local calendar only.");
		if (!validZone(zone)) throw new CalendarError("Choose a valid time zone.");
		const entries = parseEvents(content, zone);
		this.write(() => {
			for (const fields of entries) this.put(uuidv7(), fields, null);
		});
		return entries.length;
	}
	exportEvents(id: string) {
		const rows = id
			? this.db.prepare("SELECT * FROM events WHERE id=?").iterate(id)
			: this.db.prepare("SELECT * FROM events ORDER BY first,id").iterate();
		const items: { id: string; fields: Fields }[] = [];
		let bytes = 0;
		for (const row of rows) {
			bytes += Buffer.byteLength(String(row.fields));
			if (bytes > 6 * 1024 * 1024 || items.length >= 10000)
				throw new CalendarError("Export too large. Export individual appointments instead.");
			const item = record(row);
			items.push({ id: item.id, fields: item.fields });
		}
		if (!items.length) throw new CalendarError("No appointments to export.");
		return encodeEvents(items);
	}
}
