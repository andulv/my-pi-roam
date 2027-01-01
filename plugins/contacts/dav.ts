import { createHash, randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { addressBookMultiGet, type DAVResponse, propfind, syncCollection } from "tsdav";
import type { DavBook, DavTarget, LegacyTarget } from "./contract.ts";
import { editDavCard, newDavCard, readDavCard } from "./dav-card.ts";
import { targetFor } from "./dav-network.ts";
import { child, failure, folder, href, incomplete, stale, transport } from "./dav-transport.ts";
import { BookError, type Fields } from "./model.ts";
import type { Remote } from "./providers.ts";

type Collection = DavBook & { url: string; cursor: string; v4: boolean };
export type DavAccount = {
	provider: "carddav";
	dav: DavTarget | LegacyTarget;
	email: string;
	token: string;
	book: Collection;
};
const maxCards = 25_000;
const changed = "The selected CardDAV address book is unavailable. Check the account and test the connection again.";
function record(value: unknown): Record<string, unknown> {
	return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}
function many(value: unknown): Record<string, unknown>[] {
	return (Array.isArray(value) ? value : [value]).map(record);
}
function text(value: unknown) {
	const v = typeof value === "string" ? value : (record(value)._cdata ?? record(value)._text);
	return typeof v === "string" ? v : "";
}
function props(row?: DAVResponse) {
	if (!row?.ok || !row.props || !row.raw?.multistatus) incomplete();
	return row.props as Record<string, unknown>;
}
function etag(v: unknown) {
	const tag = text(v);
	if (!/^(?:W\/)?"[!#-~]{1,512}"$/.test(tag)) incomplete();
	return tag;
}
function remote(url: string, version: string, raw: string): Remote {
	if (Buffer.byteLength(raw) > 4 * 1024 * 1024) incomplete();
	const card = readDavCard(raw);
	return {
		id: JSON.stringify([url, card.uid]),
		version,
		fields: card.fields,
		...((!card.uid || card.readOnly || version.startsWith("W/")) && { readOnly: true }),
	};
}
function identity(item: Remote, book: Collection) {
	const [url, uid] = JSON.parse(item.id) as [string, string];
	return { url: child(url, book.url), uid };
}
function readOnly(set: unknown) {
	// Not every server implements DAV ACL. When present require permission to edit the collection.
	if (set === undefined) return false;
	const names = new Set(many(record(set).privilege).flatMap((p) => Object.keys(p)));
	return (
		!names.has("all") &&
		!names.has("write") &&
		!(names.has("writeContent") && names.has("bind") && names.has("unbind"))
	);
}
function tooLarge() {
	throw new BookError(`CardDAV currently supports up to ${maxCards.toLocaleString()} contacts per book.`);
}

// Previously saved books use an older picker ID. Retain it only for the exact original binding.
function collectionId(identity: string[], server: string, old?: DavAccount) {
	const hash = (parts: string[]) => createHash("sha256").update(JSON.stringify(parts)).digest("hex");
	if (old && "preset" in old.dav) {
		// v3 hashed the identity alone; v4 also supported a preset and URL suffix.
		if (old.book.id === hash(identity) || old.book.id === hash([...identity, old.dav.preset, server]))
			return old.book.id;
	}
	return hash([...identity, server]);
}

export function dav(user: string, password: Uint8Array, input: DavTarget, signal?: AbortSignal) {
	const target = targetFor(input);
	const { fetch, discovery, location } = transport(user, password, target.server, signal);
	async function discover(old?: DavAccount): Promise<Collection[]> {
		if (old && (old.email !== user || old.dav.server !== target.server)) throw new BookError(changed);
		async function find(url: string, name: string) {
			const rows = await propfind({ url, depth: "0", fetch: discovery, props: { [name]: {} } });
			if (rows.length !== 1) incomplete();
			return props(rows[0]);
		}
		const principal = href(
			record((await find(target.server, "d:current-user-principal")).currentUserPrincipal).href,
			location(),
		);
		const home = folder(
			record((await find(principal, "card:addressbook-home-set")).addressbookHomeSet).href,
			location(),
		);
		const rows = await propfind({
			url: home,
			depth: "1",
			fetch: discovery,
			props: {
				"d:displayname": {},
				"d:resourcetype": {},
				"d:current-user-privilege-set": {},
				"d:sync-token": {},
				"card:supported-address-data": {},
			},
		});
		const books: Collection[] = [];
		for (const row of rows) {
			const p = props(row);
			if (!Object.hasOwn(record(p.resourcetype), "addressbook")) continue;
			const url = folder(row.href, location());
			if (url === `${new URL(url).origin}/` || url === home || url === folder(principal, principal)) incomplete();
			const id = collectionId([user, folder(principal, principal), url], target.server, old);
			if (old && (old.book.id !== id || old.book.url !== url)) continue;
			const name = text(p.displayname).trim().slice(0, 160) || "Address book";
			const v4 = many(record(p.supportedAddressData).addressDataType).some((t) => {
				const a = record(t._attributes);
				return a.version === "4.0" && a["content-type"] === "text/vcard";
			});
			const cursor = text(p.syncToken);
			if (cursor.length > 4096 || books.length >= 100 || books.some((b) => b.id === id)) incomplete();
			books.push({ url, id, name, v4, readOnly: readOnly(p.currentUserPrivilegeSet), cursor });
		}
		if (!books.length) throw new BookError(old ? changed : "No CardDAV address books were found for this account.");
		return books;
	}

	// Capture the initial cursor during discovery, BEFORE taking the inventory. A concurrent edit
	// will either appear now or in the next delta, never between the inventory and a later cursor.
	async function inventory(book: Collection, token: string) {
		const changes = new Map<string, string | null>();
		if (token && book.cursor) {
			const rows = await syncCollection({
				url: book.url,
				fetch,
				syncToken: token,
				syncLevel: 1,
				props: { "d:getetag": {} },
				headers: { Depth: "0" },
			});
			const first = rows[0];
			if (first?.status === 403) {
				// Recover only a rejected token, never use an authorization failure as a deletion signal.
				if (typeof first.raw !== "string" || !/<(?:[\w.-]+:)?valid-sync-token[\s/>]/.test(first.raw)) failure(403);
			} else {
				const multi = first?.raw?.multistatus;
				const cursor = text(multi?.syncToken);
				if (!cursor || cursor.length > 4096 || multi?.error) incomplete();
				for (const row of rows) {
					if (!multi.response && !row.href && row.ok) continue;
					const url = child(row.href, book.url);
					if (changes.has(url)) incomplete();
					changes.set(url, row.status === 404 && !row.propStats?.length ? null : etag(props(row).getetag));
				}
				if (changes.size && cursor === token) incomplete();
				return { changes, cursor, full: false };
			}
		}
		const rows = await propfind({
			url: book.url,
			depth: "1",
			fetch,
			props: { "d:resourcetype": {}, "d:getetag": {} },
		});
		let found = false;
		for (const row of rows) {
			const p = props(row);
			if (folder(row.href, book.url) === book.url) {
				if (found || !Object.hasOwn(record(p.resourcetype), "addressbook")) incomplete();
				found = true;
				continue;
			}
			const url = child(row.href, book.url);
			if (changes.has(url) || Object.hasOwn(record(p.resourcetype), "collection")) incomplete();
			changes.set(url, etag(p.getetag));
		}
		if (!found) incomplete();
		return { changes, cursor: book.cursor, full: true };
	}
	async function snapshot(id: string, cache: Remote[], old?: DavAccount) {
		const book = (await discover(old)).find((b) => b.id === id);
		if (!book) throw new BookError(changed);
		const same = old && old.book.v4 === book.v4;
		const { changes, cursor, full } = await inventory(book, same ? old.book.cursor : "");
		const items = new Map<string, Remote>();
		for (const item of cache) {
			const { url } = identity(item, book);
			if (items.has(url)) incomplete();
			if (!full || changes.has(url)) items.set(url, item);
		}
		if (full && cache.length && !changes.size)
			throw new BookError(
				"The CardDAV server unexpectedly returned an empty book. Check the server before clearing this local copy.",
			);
		const download: string[] = [];
		for (const [url, tag] of changes) {
			if (tag === null) items.delete(url);
			else if (!same || items.get(url)?.version !== tag) download.push(url);
		}
		if (download.length > maxCards) tooLarge();
		// A delta is never passed to Directory.replace. Merge into a complete snapshot first.
		for (let i = 0; i < download.length; i += 50) {
			const pending = new Set(download.slice(i, i + 50));
			const rows = await addressBookMultiGet({
				url: book.url,
				depth: "1",
				fetch,
				objectUrls: [...pending].map((url) => new URL(url).pathname),
				props: {
					"d:getetag": {},
					"card:address-data": { _attributes: { "content-type": "text/vcard", version: book.v4 ? "4.0" : "3.0" } },
				},
			});
			for (const row of rows) {
				const url = child(row.href, book.url),
					p = props(row),
					tag = etag(p.getetag);
				if (!pending.delete(url) || tag !== changes.get(url)) incomplete();
				items.set(url, remote(url, tag, text(p.addressData)));
			}
			if (pending.size) incomplete();
		}
		if (items.size > maxCards) tooLarge();
		return { book: { ...book, cursor }, entries: [...items.values()] };
	}
	async function get(book: Collection, url: string) {
		const response = await fetch(url, {
			method: "GET",
			headers: { Accept: `text/vcard; version=${book.v4 ? "4.0" : "3.0"}` },
		});
		const raw = await response.text();
		return { raw, item: remote(url, etag(response.headers.get("etag")), raw) };
	}
	async function current(book: Collection, before: Remote) {
		if (book.readOnly || before.readOnly) throw new BookError("This CardDAV contact is read-only.");
		const { url } = identity(before, book);
		const { item, raw } = await get(book, url);
		if (
			item.id !== before.id ||
			item.version !== before.version ||
			!isDeepStrictEqual(item.fields, before.fields) ||
			item.readOnly
		)
			stale();
		return { url, raw };
	}
	async function save(book: Collection, before: Remote | null, fields: Fields) {
		if (book.readOnly) throw new BookError("This address book is read-only.");
		const uid = before ? identity(before, book).uid : randomUUID();
		const prior = before && (await current(book, before));
		const url = prior?.url ?? child(`${uid}.vcf`, book.url);
		const body = prior ? editDavCard(prior.raw, fields) : newDavCard(uid, fields);
		const headers = new Headers({ "Content-Type": "text/vcard; charset=utf-8" });
		if (before) headers.set("If-Match", before.version);
		else headers.set("If-None-Match", "*");
		const response = await fetch(url, { method: "PUT", headers, body });
		try {
			if (![200, 201, 204].includes(response.status)) incomplete();
			const { item } = await get(book, url);
			const actual = identity(item, book).uid;
			if (actual !== uid && (before || actual !== `urn:uuid:${uid}`)) incomplete();
			return item;
		} catch {
			throw new BookError(
				"The CardDAV server accepted the change but its saved copy could not be verified. Sync before retrying.",
			);
		}
	}
	async function remove(book: Collection, before: Remote) {
		const { url } = await current(book, before);
		const response = await fetch(url, { method: "DELETE", headers: { "If-Match": before.version } });
		if (![200, 204].includes(response.status)) incomplete();
	}
	return { target, discover, snapshot, save, remove };
}
