import { arr, bool, obj, opt, type Static, str } from "@earendil-works/pi-roam/v1";

/** Only errors written for the user may cross the RPC boundary. */
export class BookError extends Error {}
export class Conflict extends BookError {}
const line = str({ max: 2048 });
export const Fields = obj({
	given: line,
	family: line,
	company: line,
	title: line,
	emails: arr(line, { max: 100 }),
	phones: arr(line, { max: 100 }),
	address: str({ max: 8192 }),
	website: line,
	notes: str({ max: 32768 }),
});
export type Fields = Static<typeof Fields>;
export const Local = { favorite: bool(), groups: arr(str({ max: 80 }), { max: 50 }) };
export const Draft = obj({ fields: Fields, ...Local });
export type Draft = Static<typeof Draft>;
export const Key = { id: str({ max: 128 }), revision: str({ max: 64 }) };
const cardFields = { ...Key, fields: Fields, ...Local };
export const EditableCard = obj(cardFields);
export const Card = obj({ ...cardFields, readOnly: opt(bool()) });
export type Card = Static<typeof Card>;
export function blank(): Card {
	return {
		id: "",
		revision: "",
		favorite: false,
		groups: [],
		fields: {
			given: "",
			family: "",
			company: "",
			title: "",
			address: "",
			website: "",
			emails: [],
			phones: [],
			notes: "",
		},
	};
}
export function display(f: Fields) {
	return (
		[f.given, f.family].filter(Boolean).join(" ").trim() ||
		f.company ||
		f.emails[0] ||
		f.phones[0] ||
		"Unnamed contact"
	);
}
export function fold(value: string) {
	return value.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();
}
export function webLink(value: string) {
	if (!value || /[\s\\]/.test(value)) return;
	const url = URL.parse(/^[a-z][\w+.-]*:/i.test(value) ? value : `https://${value}`);
	if (url && ["http:", "https:"].includes(url.protocol) && !url.username && !url.password) return url.href;
}
export function check(draft: Draft, previous?: Fields) {
	const { fields: f, groups } = draft;
	if (![f.given, f.family, f.company, ...f.emails, ...f.phones].some((v) => v.trim()))
		throw new BookError("Add a name, company, email or phone number.");
	if (groups.length > 50 || groups.some((v) => !v.trim() || v.length > 80 || /[,\r\n]/.test(v)))
		throw new BookError("Use up to 50 group names, each 1–80 characters.");
	for (const [key, value] of Object.entries(f)) {
		const values = Array.isArray(value) ? value : [value];
		if (
			values.length > 100 ||
			values.some((v) => v.includes("\0") || v.length > (key === "notes" ? 32768 : key === "address" ? 8192 : 2048))
		)
			throw new BookError("A contact field is too large or contains invalid characters.");
	}
	if (f.emails.some((v) => !previous?.emails.includes(v) && !/^[^\s@,;<>]+@[^\s@,;<>]+$/.test(v)))
		throw new BookError("Enter one valid email address per field.");
	if (f.website && f.website !== previous?.website && !webLink(f.website))
		throw new BookError("Enter an HTTP or HTTPS website.");
}
