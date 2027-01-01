import { mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { checkValue, uuidv7 } from "@earendil-works/pi-roam/v1";
import type { Account } from "./auth.ts";
import { type Connected, type Page, pageSize, type Query } from "./contract.ts";
import { presets } from "./dav-presets.ts";
import { BookError, Card, Conflict, display, fold } from "./model.ts";
import type { Remote } from "./providers.ts";
import { encode, parseCards } from "./vcard.ts";

function directory(base: string, thing: string) {
	if (!/^[a-zA-Z0-9_-][a-zA-Z0-9_.-]*$/.test(thing)) throw new BookError("Invalid address book ID.");
	return join(base, "server", "catherder.contacts", thing);
}
export function destroy(base: string, thing: string) {
	rmSync(directory(base, thing), { force: true, recursive: true });
}
export function open(base: string, thing: string) {
	const root = directory(base, thing);
	mkdirSync(root, { mode: 0o700, recursive: true });
	return new Directory(join(root, "contacts.sqlite"));
}
function readCard(row: Record<string, unknown>): Card {
	return JSON.parse(String(row.card));
}
const stale = () => new Conflict("This contact changed. Cancel and reopen it before editing.");
export class Directory {
	private db: DatabaseSync;
	private fresh = false;
	constructor(path: string) {
		const db = new DatabaseSync(path);
		this.db = db;
		try {
			db.exec("PRAGMA secure_delete=ON; PRAGMA foreign_keys=ON");
			const version = db.prepare("PRAGMA user_version").get()?.user_version;
			if (!version) {
				this.fresh = true;
				db.exec(`BEGIN;
 CREATE TABLE info (key INTEGER PRIMARY KEY CHECK(key=1),source TEXT NOT NULL, account TEXT,synced TEXT NOT NULL);
 CREATE TABLE people (id TEXT PRIMARY KEY,card TEXT NOT NULL,remote TEXT UNIQUE, version TEXT, search TEXT NOT NULL, givenName TEXT NOT NULL, familyName TEXT NOT NULL, company TEXT NOT NULL);
 CREATE INDEX byGiven ON people(givenName,id);
 CREATE INDEX byFamily ON people(familyName,id);
 CREATE INDEX byCompany ON people(company,givenName,id);
 CREATE TABLE emails (id TEXT REFERENCES people(id) ON DELETE CASCADE, address TEXT NOT NULL, PRIMARY KEY(address,id));
 CREATE INDEX byPerson ON emails(id);
 PRAGMA user_version=1;`);
				db.prepare("INSERT INTO info VALUES (1,?,NULL,'')").run(uuidv7());
				db.exec("COMMIT");
			}
			// Old databases, even empty ones, have already completed setup.
			if (!version || version === 1) {
				db.exec(
					`BEGIN; ALTER TABLE info ADD COLUMN setup TEXT NOT NULL DEFAULT '' CHECK(setup IN ('','google','outlook')); PRAGMA user_version=2; COMMIT;`,
				);
			}
			if (!version || version === 1 || version === 2 || version === 3) {
				db.exec(`BEGIN;
 ALTER TABLE info RENAME COLUMN setup TO initial;
 ALTER TABLE info ADD COLUMN setup TEXT NOT NULL DEFAULT '' CHECK(setup IN ('','google','outlook','carddav'));
 UPDATE info SET setup=CASE initial WHEN 'domeneshop' THEN 'carddav' ELSE initial END;
 ALTER TABLE info DROP COLUMN initial;`);
				db.prepare(
					`UPDATE info SET account=json_set(account,'$.provider','carddav','$.dav',json(?)) WHERE json_extract(account,'$.provider')='domeneshop'`,
				).run(JSON.stringify({ preset: "domeneshop", server: presets.domeneshop.server }));
				db.exec("PRAGMA user_version=4; COMMIT;");
			} else if (version !== 4) throw new BookError("Unsupported address book database version.");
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
	prepare(provider: Connected) {
		if (!this.fresh || this.count()) throw new BookError("Cannot configure an existing address book.");
		this.db.prepare("UPDATE info SET setup=?").run(provider);
		this.fresh = false;
	}
	private requireReady() {
		if (this.info().setup) throw new BookError("Finish account setup before adding data.");
		this.fresh = false;
	}
	info(expected?: string) {
		const row = this.db.prepare("SELECT * FROM info").get();
		if (!row) throw new BookError("Missing address book information.");
		const source = String(row.source);
		if (expected !== undefined && source !== expected)
			throw new BookError("The address book account changed. Reopen it and try again.");
		return {
			source,
			setup: row.setup as Connected | "",
			account: (row.account ? JSON.parse(String(row.account)) : null) as Account | null,
			synced: String(row.synced),
		};
	}
	count() {
		return Number(this.db.prepare("SELECT count(*) AS n FROM people").get()?.n);
	}
	mayConnect(provider?: Connected) {
		const info = this.info();
		const chosen = info.account?.provider ?? info.setup;
		if (!chosen) throw new BookError("A local address book cannot be connected.");
		if (provider !== undefined && provider !== chosen)
			throw new BookError("Use another address book for a different provider.");
		return info;
	}
	status() {
		const { source, account, setup } = this.info();
		const dav = account?.provider === "carddav" ? account.book : null;
		return {
			source,
			setup,
			provider: account?.provider ?? ("local" as const),
			email: account?.email ?? "",
			bookName: dav?.name ?? "",
			...(account?.provider === "carddav" && { dav: { server: account.dav.server } }),
			readOnly: dav?.readOnly ?? false,
			total: this.count(),
		};
	}
	list({ query, filter, group, sort, anchor, offset: requested }: Query): Page {
		const { synced } = this.info();
		const clauses: string[] = [];
		const args: string[] = [];
		if (filter === "favorites") clauses.push("json_extract(card,'$.favorite')=1");
		if (filter === "group") {
			clauses.push("EXISTS(SELECT 1 FROM json_each(card,'$.groups') WHERE value=?)");
			args.push(group);
		}
		if (filter === "duplicates")
			clauses.push(
				"id IN (SELECT id FROM emails WHERE address IN (SELECT address FROM emails GROUP BY address HAVING count(*)>1))",
			);
		for (const term of fold(query).split(/\s+/).filter(Boolean)) {
			clauses.push("instr(search,?)>0");
			args.push(/^[+().\d-]+$/.test(term) && /\d/.test(term) ? term.replace(/\D/g, "") : term);
		}
		const where = clauses.length ? ` WHERE ${clauses.join(" AND ")}` : "";
		const order = sort === "family" ? "familyName" : sort === "company" ? "company,givenName" : "givenName";
		const summary = this.status();
		const matches = where
			? Number(this.db.prepare(`SELECT count(*) AS n FROM people${where}`).get(...args)?.n)
			: summary.total;
		const position = anchor
			? this.db
					.prepare(
						`SELECT pos FROM (SELECT id, row_number() OVER (ORDER BY ${order},id)-1 AS pos FROM people${where}) WHERE id=?`,
					)
					.get(...args, anchor)?.pos
			: undefined;
		const offset =
			Math.floor(Math.min(Number(position ?? requested), Math.max(0, matches - 1)) / pageSize) * pageSize;
		const cards = this.db
			.prepare(`SELECT card FROM people${where} ORDER BY ${order},id LIMIT ? OFFSET ?`)
			.all(...args, pageSize, offset)
			.map(readCard);
		const groups = this.db
			.prepare("SELECT DISTINCT value FROM people,json_each(card,'$.groups') ORDER BY value COLLATE NOCASE")
			.all()
			.map((r) => String(r.value));
		return {
			...summary,
			synced,
			matches,
			groups,
			cards,
			offset,
		};
	}
	remoteSnapshot(): Remote[] {
		return this.db
			.prepare("SELECT remote,version,card FROM people WHERE remote IS NOT NULL")
			.all()
			.map((row) => {
				const card = readCard(row);
				return {
					id: String(row.remote),
					version: String(row.version),
					fields: card.fields,
					...(card.readOnly && { readOnly: true }),
				};
			});
	}
	current(id: string, revision: string) {
		const row = this.db.prepare("SELECT * FROM people WHERE id=?").get(id);
		if (!row) throw stale();
		const card = readCard(row);
		if (card.revision !== revision) throw stale();
		const remote: Remote | null = row.remote
			? {
					id: String(row.remote),
					version: String(row.version),
					fields: card.fields,
					...(card.readOnly && { readOnly: true }),
				}
			: null;
		return { card, remote };
	}
	private put(card: Card, remote: Remote | null) {
		if (checkValue(Card, card))
			throw new BookError("A contact exceeds the supported field limits. No local changes were made.");
		const f = card.fields;
		const search = fold(
			[
				f.given,
				f.family,
				f.company,
				f.title,
				...f.emails,
				...f.phones,
				...f.phones.map((v) => v.replace(/\D/g, "")),
				...card.groups,
				f.website,
				f.address,
				f.notes,
			].join("\n"),
		);
		const name = fold(display(f));
		this.db
			.prepare(
				`INSERT INTO people VALUES (?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET card=excluded.card,remote=excluded.remote,version=excluded.version,search=excluded.search,givenName=excluded.givenName,familyName=excluded.familyName,company=excluded.company`,
			)
			.run(
				card.id,
				JSON.stringify(card),
				remote?.id ?? null,
				remote?.version ?? null,
				search,
				name,
				fold([f.family, f.given].join(" ").trim()) || name,
				fold(f.company) || "\u{10ffff}",
			);
		this.db.prepare("DELETE FROM emails WHERE id=?").run(card.id);
		for (const email of f.emails)
			if (email.trim())
				this.db.prepare("INSERT OR IGNORE INTO emails VALUES (?,?)").run(card.id, email.trim().toLowerCase());
	}
	save(card: Card, remote: Remote | null) {
		this.requireReady();
		const id = card.id || uuidv7();
		this.write(() => {
			if (card.id) this.current(card.id, card.revision);
			this.put(
				{
					...card,
					id,
					revision: uuidv7(),
					fields: remote?.fields ?? card.fields,
					...(remote?.readOnly && { readOnly: true }),
				},
				remote,
			);
		});
		return id;
	}
	remove(id: string, revision: string) {
		this.write(() => {
			this.current(id, revision);
			this.db.prepare("DELETE FROM people WHERE id=?").run(id);
		});
	}
	// Replace only after a complete fetch. Stable remote IDs retain local metadata; removed records disappear.
	replace(account: Account, entries: Remote[]) {
		this.write(() => {
			const old = this.mayConnect(account.provider);
			this.db.exec("CREATE TEMP TABLE incoming (remote TEXT PRIMARY KEY)");
			const seen = this.db.prepare("INSERT INTO incoming VALUES (?)");
			const existing = this.db.prepare("SELECT card,version FROM people WHERE remote=?");
			for (const item of entries) {
				seen.run(item.id);
				const row = existing.get(item.id);
				if (row?.version === item.version && account.provider !== "carddav") continue;
				const prev = row ? readCard(row) : undefined;
				if (
					prev &&
					row?.version === item.version &&
					prev.readOnly === item.readOnly &&
					JSON.stringify(prev.fields) === JSON.stringify(item.fields)
				)
					continue;
				const card = {
					...(item.readOnly && { readOnly: true }),
					id: prev?.id ?? uuidv7(),
					revision: uuidv7(),
					favorite: prev?.favorite ?? false,
					groups: prev?.groups ?? [],
					fields: item.fields,
				};
				this.put(card, item);
			}
			this.db.exec("DELETE FROM people WHERE remote NOT IN (SELECT remote FROM incoming); DROP TABLE incoming");
			this.db
				.prepare("UPDATE info SET setup='',source=?,account=?,synced=?")
				.run(old.account ? old.source : uuidv7(), JSON.stringify(account), new Date().toISOString());
		});
	}
	convertLocal() {
		this.write(() => {
			if (!this.info().account) throw new BookError("This address book is not connected.");
			this.db.function("uuidv7", () => uuidv7());
			this.db.exec(`UPDATE people SET remote=NULL, version=NULL,
 card=json_set(json_remove(card,'$.readOnly'),'$.revision',uuidv7())`);
			this.db.prepare("UPDATE info SET source=?,account=NULL,synced='',setup=''").run(uuidv7());
		});
	}
	importCards(content: string) {
		this.requireReady();
		if (this.info().account) throw new BookError("Import into a local address book only.");
		const contacts = parseCards(content);
		this.write(() => {
			for (const draft of contacts) this.put({ ...draft, id: uuidv7(), revision: uuidv7() }, null);
		});
		return contacts.length;
	}
	exportCards(id: string) {
		const rows = id
			? this.db.prepare("SELECT card FROM people WHERE id=?").iterate(id)
			: this.db.prepare("SELECT card FROM people ORDER BY givenName,id").iterate();
		let content = "";
		let size = 0;
		for (const row of rows) {
			const card = encode(readCard(row));
			size += Buffer.byteLength(card);
			if (size > 8 * 1024 * 1024) throw new BookError("Export exceeds 8 MiB. Export individual contacts instead.");
			content += card;
		}
		if (!content) throw new BookError("No contacts to export.");
		return content;
	}
}
