import { BookError, type Fields } from "./model.ts";
import type { Remote } from "./providers.ts";

export type Row = Record<string, unknown>;

function invalid(): never {
	throw new BookError("The contacts service returned incomplete data. Sync before retrying.");
}

export function row(value: unknown): Row {
	if (!value || typeof value !== "object" || Array.isArray(value)) invalid();
	return value as Row;
}

export function rows(value: unknown): Row[] {
	if (!Array.isArray(value)) invalid();
	return value.map(row);
}

export function text(value: unknown): string {
	if (value == null) return "";
	return typeof value === "string" ? value : invalid();
}

function same(a: string[] = [], b: string[]) {
	return a.length === b.length && a.every((v, i) => v === b[i]);
}

// Match survivors first (including duplicates), then pair replacements with vacated slots.
// Merely deleting the first email shouldn't give its label to the second.
function slots<T>(old: T[], value: (item: T) => string, next: string[]) {
	const unused = old.slice();
	const matches = next.map((v) => {
		const index = unused.findIndex((item) => value(item) === v);
		return index < 0 ? undefined : unused.splice(index, 1)[0];
	});
	return matches.map((item) => item ?? unused.shift());
}

// Google People API: arrays are unordered, and updates replace entire arrays.
export function googleSource(person: Row) {
	const source = rows(row(person.metadata).sources).find((s) => s.type === "CONTACT");
	if (!source || !text(source.etag)) invalid();
	return source;
}

function entries(person: Row, key: string) {
	const primary = (item: Row) => {
		const meta = row(item.metadata ?? {});
		return Number(!!(meta.primary || meta.sourcePrimary));
	};
	return rows(person[key] ?? []).sort((a, b) => primary(b) - primary(a));
}

function address(value: Row) {
	return (
		text(value.formattedValue) ||
		[
			value.poBox,
			value.streetAddress,
			value.extendedAddress,
			value.city,
			value.region,
			value.postalCode,
			value.country ?? value.countryCode,
		]
			.map(text)
			.filter(Boolean)
			.join(", ")
	);
}

export function googleContact(person: Row): Remote {
	const name = entries(person, "names")[0] ?? {};
	const org = entries(person, "organizations")[0] ?? {};
	const family = text(name.familyName);
	return {
		id: text(person.resourceName) || invalid(),
		version: text(googleSource(person).etag),
		fields: {
			given: text(name.givenName) || (!family ? text(name.unstructuredName) : ""),
			family,
			company: text(org.name),
			title: text(org.title),
			emails: entries(person, "emailAddresses")
				.slice(0, 100)
				.map((item) => text(item.value))
				.filter(Boolean),
			phones: entries(person, "phoneNumbers")
				.slice(0, 100)
				.map((item) => text(item.value))
				.filter(Boolean),
			address: address(entries(person, "addresses")[0] ?? {}),
			website: text(entries(person, "urls")[0]?.value),
			notes: text(entries(person, "biographies")[0]?.value),
		},
	};
}

// Don't echo generated display strings, canonical phone numbers, verification data, etc.
function writable(key: string, item: Row): Row {
	const { metadata, ...data } = item;
	delete data.formattedType;
	delete data.canonicalForm;
	if (key === "names") {
		delete data.displayName;
		delete data.displayNameLastFirst;
	}
	const meta = row(metadata ?? {});
	if (meta.sourcePrimary || meta.primary) data.metadata = { sourcePrimary: true };
	return data;
}

function values(items: Row[], key: string, next: string[]) {
	const old = slots(
		items.filter((item) => item[key]),
		(item) => text(item[key]),
		next,
	);
	return next.map((v, i) => ({ ...old[i], [key]: v })).concat(items.filter((item) => !item[key]));
}

export function googleChanges(raw: Row, before: Fields | undefined, next: Fields) {
	const patch: Row = {};
	const read = (key: string) => entries(raw, key).map((item) => writable(key, item));
	function primary(key: string, fields: Row, replace = false) {
		const [current = {}, ...rest] = read(key);
		const item: Row = { ...(replace ? { metadata: current.metadata, type: current.type } : current), ...fields };
		for (const k of Object.keys(item)) if (item[k] == null || item[k] === "") delete item[k];
		const populated = Object.keys(item).some((k) => k !== "metadata" && k !== "type" && k !== "contentType");
		patch[key] = populated ? [item, ...rest] : rest;
	}
	if ((before?.given ?? "") !== next.given || (before?.family ?? "") !== next.family) {
		primary("names", { givenName: next.given, familyName: next.family, unstructuredName: undefined });
	}
	if ((before?.company ?? "") !== next.company || (before?.title ?? "") !== next.title) {
		primary("organizations", { name: next.company, title: next.title });
	}
	// connections.list caps each collection at 100. GET has the full set; never overwrite unseen values.
	for (const [key, field] of [
		["emailAddresses", "emails"],
		["phoneNumbers", "phones"],
	] as const) {
		if (same(before?.[field], next[field])) continue;
		const items = read(key);
		if (items.length > 100)
			throw new BookError(`Only the first 100 ${field} are shown. Edit these in Google Contacts.`);
		patch[key] = values(items, "value", next[field]);
	}
	if ((before?.address ?? "") !== next.address) primary("addresses", { formattedValue: next.address }, true);
	if ((before?.website ?? "") !== next.website) primary("urls", { value: next.website });
	if ((before?.notes ?? "") !== next.notes) primary("biographies", { value: next.notes, contentType: "TEXT_PLAIN" });
	return patch;
}

// Outlook exposes fixed slots instead of labelled phone values.
const phoneKeys = ["mobilePhone", "businessPhones", "homePhones"] as const;
function numbers(raw: Row) {
	return phoneKeys.flatMap((key) => {
		const list = key === "mobilePhone" ? [raw[key]] : (raw[key] ?? []);
		if (!Array.isArray(list)) invalid();
		return list
			.map(text)
			.filter(Boolean)
			.map((value) => ({ key, value }));
	});
}

function phones(raw: Row, next: string[], patch: Row) {
	const old = numbers(raw);
	const labels = slots(old, (n) => n.value, next);
	const used = labels.map((label) => label?.key);
	for (const [i, key] of used.entries()) {
		if (key) continue;
		used[i] = phoneKeys.find((k) => used.filter((slot) => slot === k).length < (k === "mobilePhone" ? 1 : 2));
		if (!used[i])
			throw new BookError("Outlook supports up to five phone numbers: one mobile, two business and two home.");
	}
	for (const key of phoneKeys) {
		const group = next.filter((_, i) => used[i] === key);
		const previous = old.filter((n) => n.key === key).map((n) => n.value);
		if (!same(previous, group)) patch[key] = key === "mobilePhone" ? (group[0] ?? "") : group;
	}
}

function outlookAddress(raw: Row) {
	for (const key of ["businessAddress", "homeAddress", "otherAddress"]) {
		const a = row(raw[key] ?? {});
		const value = [a.street, a.city, a.state, a.postalCode, a.countryOrRegion].map(text).filter(Boolean).join(", ");
		if (value) return { key, value };
	}
	return { key: "businessAddress", value: "" };
}

export function outlookContact(raw: Row): Remote {
	return {
		id: text(raw.id) || invalid(),
		version: text(raw.changeKey) || text(raw["@odata.etag"]) || invalid(),
		fields: {
			given: text(raw.givenName) || (!raw.surname ? text(raw.displayName) : ""),
			family: text(raw.surname),
			company: text(raw.companyName),
			title: text(raw.jobTitle),
			emails: rows(raw.emailAddresses ?? [])
				.map((item) => text(item.address))
				.filter(Boolean),
			phones: numbers(raw).map((n) => n.value),
			address: outlookAddress(raw).value,
			website: text(raw.businessHomePage),
			notes: text(raw.personalNotes),
		},
	};
}

export function outlookChanges(raw: Row, before: Fields | undefined, next: Fields) {
	const patch: Row = {};
	for (const [field, key] of [
		["given", "givenName"],
		["family", "surname"],
		["company", "companyName"],
		["title", "jobTitle"],
		["website", "businessHomePage"],
		["notes", "personalNotes"],
	] as const) {
		if ((before?.[field] ?? "") !== next[field]) patch[key] = next[field];
	}
	if (!same(before?.emails, next.emails)) {
		const emails = values(rows(raw.emailAddresses ?? []), "address", next.emails);
		if (emails.length > 3) throw new BookError("Outlook supports up to three email addresses per contact.");
		patch.emailAddresses = emails;
	}
	if (!same(before?.phones, next.phones)) phones(raw, next.phones, patch);
	if ((before?.address ?? "") !== next.address) {
		// Graph requires the full physicalAddress property set. Free-form edits replace this address only.
		patch[outlookAddress(raw).key] = {
			street: next.address,
			city: "",
			state: "",
			postalCode: "",
			countryOrRegion: "",
		};
	}
	// Graph may otherwise recalculate an existing custom display name even on unrelated edits.
	if (raw.displayName && Object.keys(patch).length) {
		const full = [raw.givenName, raw.middleName, raw.surname].filter(Boolean).join(" ");
		// A display-only contact uses displayName as its given name until a surname is added.
		const displayOnly = !raw.givenName && !raw.surname;
		if (displayOnly && patch.surname) patch.givenName = next.given;
		if (("givenName" in patch || "surname" in patch) && (displayOnly || full === raw.displayName)) {
			patch.displayName = [next.given, raw.middleName, next.family].filter(Boolean).join(" ");
		} else patch.displayName = raw.displayName;
	}
	return patch;
}
