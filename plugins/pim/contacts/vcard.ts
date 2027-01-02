import ICAL from "ical.js";
import { maxFile } from "./contract.ts";
import { BookError, type Card, check, type Draft, display } from "./model.ts";

// Work on jCard data, not a line split: real address books fold lines and escape separators.
type Property = [string, object, string, ...unknown[]];
function part(value: unknown): string {
	return Array.isArray(value) ? value.map(part).join(" ") : typeof value === "string" ? value : "";
}
function decode(card: unknown): Draft {
	if (!Array.isArray(card) || card[0] !== "vcard" || !Array.isArray(card[1]) || card[2]?.length)
		throw new BookError("Choose a vCard file (.vcf).");
	const props = card[1] as Property[];
	const get = (name: string) => props.filter((p) => p[0] === name);
	const first = (name: string) => get(name)[0]?.[3];
	const items = (name: string) =>
		get(name)
			.flatMap((p) => p.slice(3))
			.map(part)
			.filter(Boolean);
	if (!["4.0", "3.0"].includes(part(first("version"))))
		throw new BookError("Only vCard 3.0 and 4.0 files are supported.");
	const n = first("n"),
		adr = first("adr");
	const [family, given] = Array.isArray(n) ? n.map(part) : [];
	const draft = {
		favorite: first("x-pi-favorite") === "1",
		groups: items("categories"),
		fields: {
			given: given || (!family ? part(first("fn")) : ""),
			family: family || "",
			company: part(first("org")),
			title: part(first("title")),
			emails: items("email"),
			phones: items("tel").map((p) => p.replace(/^tel:/i, "")),
			address: Array.isArray(adr) ? adr.map(part).filter(Boolean).join("\n") : part(adr),
			website: part(first("url")),
			notes: part(first("note")),
		},
	};
	check(draft);
	return draft;
}
export function parseCards(text: string): Draft[] {
	if (Buffer.byteLength(text) > maxFile) throw new BookError("Import up to 4 MiB at once.");
	try {
		const parsed = ICAL.parse(text.trim()) as unknown[];
		const cards = parsed[0] === "vcard" ? [parsed] : parsed;
		if (!cards.length || cards.length > 5000) throw new BookError("Import between 1 and 5,000 contacts at once.");
		return cards.map(decode);
	} catch (e) {
		if (e instanceof BookError) throw e;
		throw new BookError("Could not read this vCard file. No contacts imported.");
	}
}
export function encode(card: Card) {
	const f = card.fields;
	const props: Property[] = [
		["version", {}, "text", "4.0"],
		["fn", {}, "text", display(f)],
		["n", {}, "text", [f.family, f.given, "", "", ""]],
	];
	function add(name: string, value: string) {
		if (value) props.push([name, {}, "text", value]);
	}
	if (f.company) props.push(["org", {}, "text", [f.company]]);
	add("title", f.title);
	for (const v of f.emails) add("email", v);
	for (const v of f.phones) add("tel", v);
	if (f.address) props.push(["adr", {}, "text", ["", "", f.address, "", "", "", ""]]);
	if (f.website) props.push(["url", {}, "uri", f.website.replace(/[\r\n]/g, "")]);
	add("note", f.notes);
	if (card.groups.length) props.push(["categories", {}, "text", ...card.groups]);
	if (card.favorite) add("x-pi-favorite", "1");
	// Strip bare CRs before serialization: no field can inject an additional content line.
	return ICAL.stringify(["vcard", props, []]).replace(/\r(?!\n)/g, "");
}
