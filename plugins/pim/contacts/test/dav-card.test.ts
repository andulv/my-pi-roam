import assert from "node:assert/strict";
import { it } from "node:test";
import ICAL from "ical.js";
import { editDavCard, newDavCard, readDavCard } from "../dav-card.ts";
import { BookError, blank } from "../model.ts";

const uid = "54807fb9-a31b-4129-b551-8e2931aef615";
const card = (...lines: string[]) => ["BEGIN:VCARD", ...lines, "END:VCARD", ""].join("\r\n");
const basic = card("VERSION:3.0", `UID:${uid}`, "N:Li;Alex;;;", "FN:Alex Li");
const base = readDavCard(basic).fields;

it("creates a single 3.0 vCard with UID, N, FN and escaped, folded UTF-8 values", () => {
	const fields = {
		given: "Æsa",
		family: "Øst;Ås",
		company: "Lab, Inc; Oslo",
		title: "Chef",
		emails: ["a@example.org", "a@example.net"],
		phones: ["+47 1111", "2222"],
		address: "Main, 3; Unit A\nOslo",
		website: "https://example.org/",
		notes: `a, b\\c\n${"ÆØÅ😀".repeat(30)}\nEND:VCARD\nBEGIN:VCARD\nUID:other`,
	};
	const raw = newDavCard(uid, fields);
	assert.ok(raw.startsWith(`BEGIN:VCARD\r\nVERSION:3.0\r\nUID:${uid}\r\n`));
	assert.ok(raw.includes("N:Øst\\;Ås;Æsa;;;\r\n"));
	assert.ok(raw.includes("FN:Æsa Øst;Ås\r\n"));
	assert.match(raw, /\r\n /);
	assert.equal(ICAL.parse(raw)[0], "vcard");
	assert.deepEqual(readDavCard(raw), { uid, fields, readOnly: false });
});

it("round-trips generated display names without manufacturing personal names", () => {
	for (const partial of [{ company: "Lab" }, { emails: ["a@example.org"] }, { phones: ["555"] }]) {
		const fields = { ...blank().fields, ...partial };
		const raw = newDavCard(`urn:uuid:${uid}`, fields);
		assert.ok(raw.includes("\r\nN:;;;;\r\n"));
		assert.deepEqual(readDavCard(raw), { uid: `urn:uuid:${uid}`, fields, readOnly: false });
	}
});

const fixture = card(
	"VERSION:3.0",
	`UID:${uid}`,
	"FN:Dr. Alex Maria Li Jr.",
	"N:Li;Alex;Maria;Dr.;Jr.",
	"ORG:Lab;Engineering;Research",
	"TITLE:Engineer",
	"item1.EMAIL;TYPE=HOME;TYPE=INTERNET:a@example.org",
	"item1.X-ABLabel:My label",
	"item2.EMAIL;TYPE=WORK:b@example.org",
	"item2.X-ABLabel:Office",
	"TEL;TYPE=CELL:+47 123",
	"TEL;TYPE=WORK:555",
	'item3.ADR;TYPE=HOME;X-PARAM="test:abc":Box 2;Unit 4;Main\\, 1;Oslo;;0001;Norway',
	"item3.X-ABADR:no",
	"ADR;TYPE=WORK:;;Elsewhere;Oslo;;;Norway",
	"URL:https://example.org",
	"PHOTO;ENCODING=b;TYPE=JPEG:YWJj",
	" ZGVm",
	"NOTE:Hello, there\\nÆØ",
	" Å",
	"CATEGORIES:Group A,Group B",
	"X-Pi-Favorite:1",
	'X-Unknown;X-PARAM="hello:world":unusual;value,here',
);

it("shows first structured values and patches just a note on the full server card", () => {
	const { fields, readOnly } = readDavCard(fixture.replaceAll("\r\n", "\n"));
	assert.equal(readOnly, false);
	assert.deepEqual(fields, {
		...base,
		company: "Lab",
		title: "Engineer",
		emails: ["a@example.org", "b@example.org"],
		phones: ["+47 123", "555"],
		address: "Box 2\nUnit 4\nMain, 1\nOslo\n0001\nNorway",
		website: "https://example.org",
		notes: "Hello, there\nÆØÅ",
	});
	const fresh = fixture.replace("X-Unknown", "X-Fresh");
	assert.equal(
		editDavCard(fresh, { ...fields, notes: "Edited\n☃" }),
		fresh.replace("NOTE:Hello, there\\nÆØ\r\n Å", "NOTE:Edited\\n☃"),
	);
});

it("keeps other name parts, organizational units, Apple labels and non-street address components", () => {
	const fields = readDavCard(fixture).fields;
	const next = {
		...fields,
		given: "Al",
		company: "New; Co",
		address: fields.address.replace("Main, 1", "East; 3"),
		emails: ["new@example.com", "b@example.org"],
		phones: ["555", "444"],
		title: "",
	};
	const raw = editDavCard(fixture, next);
	assert.deepEqual(readDavCard(raw).fields, next);
	const unfolded = raw.replaceAll("\r\n ", "");
	for (const line of [
		"N:Li;Al;Maria;Dr.;Jr.",
		"FN:Dr. Al Maria Li Jr.",
		"ORG:New\\; Co;Engineering;Research",
		'item3.ADR;TYPE=HOME;X-PARAM="test:abc":Box 2;Unit 4;East\\; 3;Oslo;;0001;Norway',
		"ADR;TYPE=WORK:;;Elsewhere;Oslo;;;Norway",
		"item3.X-ABADR:no",
		"item1.EMAIL;TYPE=HOME;TYPE=INTERNET:new@example.com",
		"item1.X-ABLabel:My label",
		"item2.EMAIL;TYPE=WORK:b@example.org",
		"item2.X-ABLabel:Office",
		"TEL;TYPE=WORK:555",
		"TEL;TYPE=CELL:444",
	])
		assert.ok(unfolded.includes(`${line}\r\n`), line);
	assert.doesNotMatch(raw, /TITLE:/);
	assert.throws(() => editDavCard(fixture, { ...fields, address: "Completely different" }), BookError);
});

it("never transfers a deleted value's label to a survivor or leaves it orphaned", () => {
	const fields = readDavCard(fixture).fields;
	const raw = editDavCard(fixture, { ...fields, emails: ["b@example.org"] });
	assert.doesNotMatch(raw, /item1\./);
	assert.match(raw, /item2.EMAIL;TYPE=WORK:b@example.org/);
	assert.match(raw, /item2.X-ABLabel:Office/);
	assert.throws(
		() =>
			editDavCard(fixture.replace("item1.X-ABLabel", "item1.X-Unknown"), { ...fields, emails: ["b@example.org"] }),
		BookError,
	);
});

it("retains v4, a custom FN, tel: URI and remote photo without fetching it", (t) => {
	const fetch = t.mock.method(globalThis, "fetch", () => assert.fail("unexpected request"));
	const raw = card(
		"VERSION:4.0",
		`UID:urn:uuid:${uid}`,
		"FN:Custom name",
		"N:Li;Alex;;;",
		"TEL;TYPE=cell:tel:+47123",
		"PHOTO:https://example.org/private.jpg",
	);
	const { fields } = readDavCard(raw);
	assert.deepEqual(fields.phones, ["+47123"]);
	const next = { ...fields, given: "Al", phones: ["+47234", "123 456"], website: "https://example.org/a,b" };
	const edited = editDavCard(raw, next);
	assert.deepEqual(readDavCard(edited), { uid: `urn:uuid:${uid}`, fields: next, readOnly: false });
	assert.match(edited, /VERSION:4.0/);
	assert.match(edited, /FN:Custom name/);
	assert.match(edited, /TEL;TYPE=cell:tel:\+47234/);
	assert.match(edited, /TEL;VALUE=TEXT:123 456/);
	assert.ok(edited.includes("URL:https://example.org/a,b"));
	assert.match(edited, /PHOTO:https:\/\/example.org\/private.jpg/);
	assert.equal(fetch.mock.callCount(), 0);
});

it("refuses ambiguous label reassignment and lossy promotion of hidden fields", () => {
	const raw = fixture
		.replace("+47 123", "555")
		.replace("URL:https://example.org", "URL:https://example.org\r\nURL:https://other.example.org");
	const { fields } = readDavCard(raw);
	assert.throws(() => editDavCard(raw, { ...fields, phones: ["555"] }), BookError);
	assert.throws(() => editDavCard(raw, { ...fields, website: "" }), BookError);
	assert.ok(
		editDavCard(raw, { ...fields, website: "https://new.example.org" }).includes("URL:https://other.example.org"),
	);
});

it("marks groups, missing UID/FN and unsupported variants read-only and refuses edits", () => {
	const noUid = basic.replace(`UID:${uid}\r\n`, "");
	assert.equal(readDavCard(noUid).uid, "");
	for (const raw of [
		noUid,
		basic.replace("FN:Alex Li\r\n", ""),
		basic.replace("FN:", "X-ADDRESSBOOKSERVER-KIND:group\r\nFN:"),
		card("VERSION:4.0", "UID:a", "KIND:group", "FN:Team"),
		card("VERSION:4.0", "UID:a", "FN:Team", "MEMBER:urn:uuid:b"),
		basic.replace("FN:", "FN;ENCODING=QUOTED-PRINTABLE:"),
		basic.replace("FN:", "FN:Alternate\r\nFN:"),
	]) {
		const { fields, readOnly } = readDavCard(raw);
		assert.equal(readOnly, true);
		assert.throws(() => editDavCard(raw, { ...fields, notes: "edit" }), BookError);
	}
});

it("rejects malformed data without leaking raw vCard values", () => {
	for (const raw of [
		basic + basic,
		"",
		basic.replace("3.0", "2.1"),
		basic.replace("FN:", "UID:other\r\nFN:"),
		basic.replace("END:VCARD", "END:VCALENDAR"),
		basic.replace("FN:", "NOTE:secret\rX-Test:injected\r\nFN:"),
		basic.replace("FN:", 'FN;X="secret:'),
		basic.replace("FN:", "BEGIN:VCARD\r\nFN:"),
	]) {
		assert.throws(
			() => readDavCard(raw),
			(e) => e instanceof BookError && !e.message.includes("secret"),
		);
	}
});

it("rejects content-line injection, including CR in text and newline in non-text values", () => {
	for (const value of ["\rUID:other", "\r\nUID:other", "\nUID:other", "\0UID:other"]) {
		assert.throws(() => newDavCard(`id${value}`, base), BookError);
		for (const partial of [
			{ phones: [`123${value}`] },
			{ website: `example.org${value}` },
			{ given: `Name${value}` },
			...(value.includes("\r") ? [{ notes: `hello${value}` }] : []),
		]) {
			assert.throws(() => newDavCard(uid, { ...base, ...partial }), BookError);
			assert.throws(() => editDavCard(basic, { ...base, ...partial }), BookError);
		}
	}
});
