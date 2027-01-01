import { isDeepStrictEqual } from "node:util";
import ICAL from "ical.js";
import { maxFile } from "./contract.ts";
import { BookError, blank, check, display, type Fields } from "./model.ts";

type DavCard = { uid: string; fields: Fields; readOnly: boolean };
type Part = string | string[];
type Property = {
	name: string;
	params: Record<string, unknown>;
	type: string;
	value: unknown;
	header: string;
	raw: string;
};

function invalid(): never {
	throw new BookError("The CardDAV server returned an invalid or unsupported vCard. Sync before retrying.");
}
function unsafe(): never {
	throw new BookError("This change can't safely preserve the vCard. Edit this contact in another CardDAV app.");
}

// Keep the original folded lines, including unknown properties, photos and repeated parameters.
// ICAL handles values and escaping; reserializing the whole component can change unrelated data.
function parse(raw: string) {
	if (Buffer.byteLength(raw) > maxFile || /\r(?!\n)|\0/.test(raw)) invalid();
	const lines = raw
		.replace(/\r\n/g, "\n")
		.trim()
		.split(/\n(?![ \t])/, 10001);
	if (
		lines.length > 10000 ||
		lines.shift()?.toUpperCase() !== "BEGIN:VCARD" ||
		lines.pop()?.toUpperCase() !== "END:VCARD"
	)
		invalid();
	const v4 = lines[0]?.toUpperCase() === "VERSION:4.0";
	const design = v4 ? ICAL.design.vcard : ICAL.design.vcard3;
	const props = lines.map((folded): Property => {
		const line = folded.replace(/\n[ \t]/g, "");
		// A colon inside a quoted parameter is not the start of the value.
		const header = /^(?:[\w-]+\.)?[\w-]+(?:;[\w-]+=(?:[^";:]|"[^"]*")*)*:/.exec(line.slice(0, 8192))?.[0];
		if (!header) invalid();
		const [name, params, type, ...values] = ICAL.parse.property(line, design);
		if (name === "begin" || name === "end") invalid();
		// ICAL treats unescaped commas in 3.0 NOTE as a list.
		const value = name === "note" ? values.join(",") : values[0];
		return { name, params, type, value, header, raw: folded.replace(/\n/g, "\r\n") };
	});
	const all = (name: string) => props.filter((p) => p.name === name);
	const first = (name: string) => props.find((p) => p.name === name);
	if (
		all("version").length !== 1 ||
		first("version")?.raw.toUpperCase() !== (v4 ? "VERSION:4.0" : "VERSION:3.0") ||
		all("uid").length > 1
	)
		invalid();
	return { props, design, v4, all, first };
}
type Source = ReturnType<typeof parse>;
function text(p?: Property): string {
	if (!p) return "";
	return typeof p.value === "string" ? p.value : invalid();
}
function parts(p?: Property): Part[] {
	if (!p) return [];
	const items = Array.isArray(p.value) ? p.value : [p.value];
	if (!items.every((v) => typeof v === "string" || (Array.isArray(v) && v.every((s) => typeof s === "string"))))
		invalid();
	return items;
}
function part(v: Part = "") {
	return Array.isArray(v) ? v.join(" ") : v;
}
function address(items: Part[]) {
	return items.map(part).filter(Boolean).join("\n");
}
function item(p: Property) {
	return p.name === "tel" ? text(p).replace(/^tel:/i, "") : text(p);
}

function unsupported(p: Property) {
	if (p.name === "kind" || p.name === "x-addressbookserver-kind") return !/^(individual|org)$/i.test(text(p));
	if (p.name === "member" || p.name === "x-addressbookserver-member") return true;
	if (!["uid", "fn", "n", "org", "title", "email", "tel", "adr", "url", "note"].includes(p.name)) return false;
	const { encoding, altid, charset } = p.params;
	if (encoding || altid || (charset && String(charset).toLowerCase() !== "utf-8")) return true;
	if (p.type === "uri") return !["uid", "url", "tel"].includes(p.name);
	if (p.type === "phone-number") return p.name !== "tel";
	return p.type !== "text";
}

function decode({ first, all, props }: Source): DavCard {
	const uid = text(first("uid"));
	if (uid.length > 2048 || /[\r\n]/.test(uid) || uid.trim() !== uid) invalid();
	const fn = text(first("fn"));
	const [family, given] = parts(first("n"));
	const fields = {
		given: part(given),
		family: part(family),
		company: part(parts(first("org"))[0]),
		title: text(first("title")),
		emails: all("email").map(item).filter(Boolean),
		phones: all("tel").map(item).filter(Boolean),
		address: address(parts(first("adr"))),
		website: text(first("url")),
		notes: text(first("note")),
	};
	// Don't turn a generated FN on a company- or email-only card into a personal name.
	if (
		!given &&
		!family &&
		(fn !== display(fields) || (!fields.company && !fields.emails.length && !fields.phones.length))
	)
		fields.given = fn;
	check({ fields, groups: [], favorite: false }, fields);
	const readOnly = !uid || !fn.trim() || all("fn").length > 1 || all("n").length > 1 || props.some(unsupported);
	return { uid, fields, readOnly };
}

function read(raw: string) {
	try {
		const source = parse(raw);
		return { source, card: decode(source) };
	} catch {
		// A parser exception may quote the full offending line.
		invalid();
	}
}
export function readDavCard(raw: string): DavCard {
	return read(raw).card;
}

function updatedAddress(p: Property | undefined, next: string) {
	const adr = parts(p);
	if (Array.isArray(adr[2])) unsafe();
	// Only the street can be represented as free text. Preserve city, ZIP, etc. exactly.
	const prefix = address(adr.slice(0, 2));
	const suffix = address(adr.slice(3));
	while (adr.length < 7) adr.push("");
	adr[2] = next.slice(prefix ? prefix.length + 1 : 0, suffix ? -suffix.length - 1 : undefined);
	if (address(adr) !== next) throw new BookError("Only street lines can be changed in this structured address.");
	return next ? adr : "";
}

function write(uid: string, next: Fields, before: Fields, source?: Source) {
	check({ fields: next, groups: [], favorite: false }, before);
	if (!uid || uid.length > 2048 || uid.trim() !== uid || /[\r\n\0]/.test(uid)) unsafe();
	for (const [key, value] of Object.entries(next)) {
		const values = Array.isArray(value) ? value : [value];
		const forbidden = key === "notes" || key === "address" ? /\r/ : /[\r\n]/;
		if (values.some((v) => forbidden.test(v))) unsafe();
	}
	const design = source?.design ?? ICAL.design.vcard3;
	const props = source?.props ?? [];
	const changes = new Map<Property, string>();
	const added: string[] = [];
	function encode(name: string, value: string | Part[], p?: Property) {
		const type = p?.type ?? (name === "url" ? "uri" : name === "tel" && !source?.v4 ? "phone-number" : "text");
		// ical.js applies text comma escaping to 4.0 URIs. A URI isn't a text list.
		if (type === "uri" && typeof value === "string") {
			if (/[\s\\]/.test(value)) unsafe();
			return ICAL.helpers.foldline((p?.header ?? `${name.toUpperCase()}:`) + value);
		}
		const line = ICAL.stringify.property([name, {}, type, value], design, true);
		if (/[\r\n]/.test(line)) unsafe();
		return ICAL.helpers.foldline(p ? p.header + line.slice(line.indexOf(":") + 1) : line);
	}
	function remove(p: Property) {
		const group = p.params.group;
		if (group) {
			for (const other of props) {
				if (p === other || other.params.group !== group) continue;
				if (other.name !== "x-ablabel" && other.name !== "x-abadr") unsafe();
				changes.set(other, "");
			}
		}
		changes.set(p, "");
	}
	function set(name: string, value: string | Part[]) {
		const p = source?.first(name);
		if (!p) added.push(encode(name, value));
		else if (value) changes.set(p, encode(name, value, p));
		else remove(p);
	}
	if (!source) {
		set("version", "3.0");
		set("uid", uid);
	}
	const n = parts(source?.first("n"));
	const full = () => [n[3], n[1], n[2], n[0], n[4]].map(part).filter(Boolean).join(" ");
	const fn = text(source?.first("fn"));
	const wasFull = fn === full();
	if (!source || before.family !== next.family || before.given !== next.given) {
		if (Array.isArray(n[0]) || Array.isArray(n[1])) unsafe();
		while (n.length < 5) n.push("");
		n[0] = next.family;
		n[1] = next.given;
		set("n", n);
	}
	// Preserve a custom display name, even if it differs from the structured name.
	const formatted = (wasFull && full()) || display(next);
	if (!source || ((wasFull || fn === display(before)) && fn !== formatted)) set("fn", formatted);
	if (before.company !== next.company) {
		const org = parts(source?.first("org"));
		org[0] = next.company;
		set("org", org.some(Boolean) ? org : "");
	}
	if (before.address !== next.address) set("adr", updatedAddress(source?.first("adr"), next.address));
	if (before.title !== next.title) set("title", next.title);
	if (before.website !== next.website) set("url", next.website);
	if (before.notes !== next.notes) set("note", next.notes);
	for (const [name, key] of [
		["email", "emails"],
		["tel", "phones"],
	] as const) {
		if (isDeepStrictEqual(before[key], next[key])) continue;
		const old = source?.all(name).filter(item) ?? [];
		if (new Set(before[key]).size !== old.length) unsafe();
		// Match survivors before assigning replacements so a deletion never moves a label.
		const unused = old.slice();
		const matches = next[key].map((v) => {
			const index = unused.findIndex((p) => item(p) === v);
			return index < 0 ? undefined : unused.splice(index, 1)[0];
		});
		const lines = next[key].map((v, i) => {
			const p = matches[i] ?? unused.shift();
			if (p && item(p) === v) return p.raw;
			if (p && name === "tel") {
				if (p.type === "uri" && /^[a-z][\w+.-]*:/i.test(item(p))) unsafe();
				if (p.type === "uri" || /^tel:/i.test(text(p))) v = `tel:${v}`;
			}
			return encode(name, v, p);
		});
		for (const p of old) {
			if (unused.includes(p)) remove(p);
			else changes.set(p, lines.shift() ?? unsafe());
		}
		added.push(...lines);
	}
	const lines = props.map((p) => changes.get(p) ?? p.raw).filter(Boolean);
	const raw = ["BEGIN:VCARD", ...lines, ...added, "END:VCARD", ""].join("\r\n");
	// Refuse any lossy round-trip (e.g. deleting the first of two hidden alternatives).
	const saved = readDavCard(raw);
	if (saved.readOnly || saved.uid !== uid || !isDeepStrictEqual(saved.fields, { ...next })) unsafe();
	return raw;
}

export function newDavCard(uid: string, fields: Fields): string {
	return write(uid, fields, blank().fields);
}
export function editDavCard(raw: string, next: Fields): string {
	const { source, card } = read(raw);
	if (card.readOnly) unsafe();
	return write(card.uid, next, card.fields, source);
}
