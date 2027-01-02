import assert from "node:assert/strict";
import { it, type TestContext } from "node:test";
import { BookError, blank } from "../model.ts";
import { provider } from "../providers.ts";

const people = "https://people.googleapis.com/v1/";
const contacts = "https://graph.microsoft.com/v1.0/me/contacts";
const token = "secret-token";

function mock(t: TestContext, ...responses: unknown[]) {
	const calls: Request[] = [];
	t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
		const request = new Request(url, init);
		calls.push(request);
		request.signal.throwIfAborted();
		const reply = responses.shift();
		if (reply instanceof Error) throw reply;
		return reply instanceof Response ? reply : Response.json(reply);
	});
	return calls;
}

const source = { type: "CONTACT", id: "12", etag: "contact-v1" };
const person = {
	resourceName: "people/c12",
	etag: "person-v1",
	metadata: { sources: [source] },
	names: [{ givenName: "Alex", familyName: "Li", middleName: "Taylor", displayName: "Alex Taylor Li" }],
	organizations: [
		{ name: "Old job" },
		{ name: "ACME", title: "Chef", department: "Kitchen", metadata: { primary: true } },
	],
	emailAddresses: [
		{ value: "old@example.com", type: "home" },
		{ value: "now@example.com", type: "Studio", displayName: "Alex", metadata: { primary: true, verified: true } },
	],
	phoneNumbers: [
		{ value: "555", type: "work", canonicalForm: "+1555" },
		{ value: "444", type: "home" },
	],
	addresses: [
		{ type: "home", city: "Paris" },
		{ type: "Office", formattedValue: "Main St, York", city: "York", metadata: { primary: true } },
	],
	urls: [
		{ value: "old.example", type: "blog" },
		{ value: "current.example", type: "work", metadata: { primary: true } },
	],
	biographies: [{ value: "A\nB", contentType: "TEXT_PLAIN" }],
};
const fields = {
	given: "Alex",
	family: "Li",
	company: "ACME",
	title: "Chef",
	emails: ["now@example.com", "old@example.com"],
	phones: ["555", "444"],
	address: "Main St, York",
	website: "current.example",
	notes: "A\nB",
};
const googleBefore = { id: person.resourceName, version: source.etag, fields };

it("lists saved Google contacts, primary first, with opaque page tokens and a stable field mask", async (t) => {
	const nextPageToken = "https://other.example/?foo=+&sources=bad";
	const calls = mock(
		t,
		{ connections: [person], nextPageToken },
		{ connections: [{ ...person, resourceName: "people/c13" }] },
		{},
	);
	const api = provider("google", token);
	assert.deepEqual(await api.list(), [googleBefore, { ...googleBefore, id: "people/c13" }]);
	assert.deepEqual(await api.list(), []);
	const first = new URL(calls[0].url);
	assert.equal(first.origin + first.pathname, `${people}people/me/connections`);
	assert.equal(first.searchParams.get("sources"), "READ_SOURCE_TYPE_CONTACT");
	assert.match(first.searchParams.get("personFields")!, /metadata/);
	first.searchParams.set("pageToken", nextPageToken);
	assert.equal(calls[1].url, first.href);
	for (const call of calls) {
		assert.equal(call.redirect, "error");
		assert.equal(call.headers.get("authorization"), `Bearer ${token}`);
	}
});

it("creates through people:createContact and uses the assigned id and source version", async (t) => {
	const calls = mock(t, person);
	assert.deepEqual(await provider("google", token).save(null, fields), googleBefore);
	assert.equal(calls[0].method, "POST");
	assert.ok(calls[0].url.startsWith(`${people}people:createContact?`));
	assert.deepEqual(await calls[0].json(), {
		names: [{ givenName: "Alex", familyName: "Li" }],
		organizations: [{ name: "ACME", title: "Chef" }],
		emailAddresses: fields.emails.map((value) => ({ value })),
		phoneNumbers: [{ value: "555" }, { value: "444" }],
		addresses: [{ formattedValue: fields.address }],
		urls: [{ value: fields.website }],
		biographies: person.biographies,
	});
});

it("patches only edited Google fields, preserving labels, hidden values and non-primary entries", async (t) => {
	const calls = mock(t, person, { ...person, metadata: { sources: [{ ...source, etag: "new" }] } });
	const saved = await provider("google", token).save(googleBefore, {
		...fields,
		given: "Al",
		title: "Cook",
		emails: ["now@example.com"],
		phones: ["444", "666"],
		address: "Elsewhere",
		website: "",
	});
	assert.equal(saved.version, "new");
	assert.equal(calls[0].method, "GET");
	assert.equal(calls[1].method, "PATCH");
	const url = new URL(calls[1].url);
	assert.equal(url.origin + url.pathname, `${people}people/c12:updateContact`);
	assert.deepEqual(url.searchParams.get("updatePersonFields")?.split(",").sort(), [
		"addresses",
		"emailAddresses",
		"names",
		"organizations",
		"phoneNumbers",
		"urls",
	]);
	const metadata = { sourcePrimary: true };
	assert.deepEqual(await calls[1].json(), {
		etag: person.etag,
		metadata: { sources: [source] },
		names: [{ givenName: "Al", familyName: "Li", middleName: "Taylor" }],
		organizations: [{ name: "ACME", title: "Cook", department: "Kitchen", metadata }, person.organizations[0]],
		emailAddresses: [{ value: "now@example.com", displayName: "Alex", type: "Studio", metadata }],
		phoneNumbers: [
			{ value: "444", type: "home" },
			{ value: "666", type: "work" },
		],
		addresses: [{ formattedValue: "Elsewhere", type: "Office", metadata }, person.addresses[0]],
		urls: [person.urls[0]],
	});
});

it("never replaces a Google array truncated by connections.list", async (t) => {
	const phoneNumbers = Array.from({ length: 101 }, (_, i) => ({ value: String(i) }));
	const full = { ...person, phoneNumbers };
	const calls = mock(t, { connections: [{ ...full, phoneNumbers: phoneNumbers.slice(0, 100) }] }, full, full, full);
	const api = provider("google", token);
	const [before] = await api.list();
	await assert.rejects(api.save(before, { ...before.fields, phones: [] }), /first 100/);
	const saved = await api.save(before, { ...before.fields, notes: "New" });
	assert.equal(saved.fields.phones.length, 100);
	assert.equal(new URL(calls[3].url).searchParams.get("updatePersonFields"), "biographies");
});

it("preflights Google deletes and treats updateContact failedPrecondition as a conflict", async (t) => {
	const calls = mock(
		t,
		person,
		Response.json({ error: { status: "FAILED_PRECONDITION" } }, { status: 400 }),
		person,
		{},
	);
	const api = provider("google", token);
	await assert.rejects(api.save(googleBefore, { ...fields, notes: "" }), /changed/);
	assert.deepEqual((await calls[1].json()).biographies, []);
	await api.remove(googleBefore);
	assert.deepEqual(
		calls.map((c) => c.method),
		["GET", "PATCH", "GET", "DELETE"],
	);
	assert.equal(calls[3].url, `${people}people/c12:deleteContact`);
});

const contact = {
	id: "AAM/1+=",
	changeKey: "C1",
	"@odata.etag": 'W/"C1"',
	displayName: "Chef Alex",
	givenName: "Alex",
	surname: "Li",
	companyName: "ACME",
	jobTitle: "Chef",
	businessHomePage: fields.website,
	personalNotes: fields.notes,
	emailAddresses: [
		{ address: fields.emails[0], name: "Work" },
		{ address: fields.emails[1], name: "Alex", type: "personal" },
	],
	businessPhones: ["555"],
	mobilePhone: null,
	homePhones: ["444"],
	businessAddress: {},
	homeAddress: { street: "Main St", city: "York" },
	otherAddress: { city: "Paris" },
	categories: ["Team"],
};
const outlookBefore = { id: contact.id, version: contact.changeKey, fields };

it("lists the default Outlook contacts folder, using Graph's nextLink intact even after empty pages", async (t) => {
	const link = `${contacts}?$top=100&$skiptoken=A%2bB%3D`;
	const calls = mock(t, { value: [], "@odata.nextLink": link }, { value: [contact] });
	assert.deepEqual(await provider("outlook", token).list(), [outlookBefore]);
	assert.equal(calls[0].url.split("?")[0], contacts);
	assert.equal(calls[1].url, link);
	assert.equal(calls[1].headers.get("authorization"), `Bearer ${token}`);
	assert.equal(calls[1].redirect, "error");
});

it("creates Outlook contacts with fixed slots, refusing overflow rather than dropping extra values", async (t) => {
	const calls = mock(t, Response.json(contact, { status: 201 }));
	const api = provider("outlook", token);
	const draft = { ...blank().fields, given: "Alex", phones: ["1", "2", "3", "4", "5"], emails: fields.emails };
	await assert.rejects(api.save(null, { ...draft, phones: [...draft.phones, "6"] }), /five phone/);
	await assert.rejects(api.save(null, { ...draft, emails: [...draft.emails, ...draft.emails] }), /three email/);
	assert.deepEqual(await api.save(null, draft), outlookBefore);
	assert.equal(calls.length, 1);
	assert.equal(calls[0].url, contacts);
	assert.equal(calls[0].method, "POST");
	assert.deepEqual(await calls[0].json(), {
		givenName: "Alex",
		mobilePhone: "1",
		businessPhones: ["2", "3"],
		homePhones: ["4", "5"],
		emailAddresses: fields.emails.map((address) => ({ address })),
	});
});

it("Outlook keeps custom names, phone slots, email labels, untouched addresses and categories; conditionally deletes", async (t) => {
	const calls = mock(t, contact, contact, contact, new Response(null, { status: 204 }));
	const api = provider("outlook", token);
	await api.save(outlookBefore, { ...fields, emails: [fields.emails[1]], phones: ["444"], address: "New", notes: "" });
	assert.deepEqual(await calls[1].json(), {
		displayName: "Chef Alex",
		emailAddresses: [contact.emailAddresses[1]],
		businessPhones: [],
		personalNotes: "",
		homeAddress: { street: "New", city: "", state: "", postalCode: "", countryOrRegion: "" },
	});
	await api.remove(outlookBefore);
	assert.deepEqual(
		calls.map((c) => c.method),
		["GET", "PATCH", "GET", "DELETE"],
	);
	for (const call of calls) assert.equal(call.url, `${contacts}/AAM%2F1%2B%3D`);
	for (const i of [1, 3]) assert.equal(calls[i].headers.get("if-match"), contact["@odata.etag"]);
});

it("preflights no-op saves without writing and preserves an Outlook display-only name when adding a surname", async (t) => {
	const raw = { id: "A", changeKey: "1", displayName: "Pat" };
	const updated = { ...raw, changeKey: "2", displayName: "Pat Day", givenName: "Pat", surname: "Day" };
	const calls = mock(t, { value: [raw] }, raw, raw, updated);
	const api = provider("outlook", token);
	const [before] = await api.list();
	assert.equal(before.fields.given, "Pat");
	assert.deepEqual(await api.save(before, before.fields), before);
	const saved = await api.save(before, { ...before.fields, family: "Day" });
	assert.equal(saved.version, "2");
	assert.deepEqual(
		calls.map((c) => c.method),
		["GET", "GET", "GET", "PATCH"],
	);
	assert.deepEqual(await calls[3].json(), { givenName: "Pat", surname: "Day", displayName: "Pat Day" });
});

it("never writes stale records or retries a write after a 412", async (t) => {
	const changed = { ...person, metadata: { sources: [{ ...source, etag: "different" }] } };
	const calls = mock(
		t,
		changed,
		changed,
		{ ...contact, changeKey: "different" },
		contact,
		new Response(null, { status: 412 }),
	);
	const google = provider("google", token);
	const outlook = provider("outlook", token);
	await assert.rejects(google.remove(googleBefore), /changed/);
	await assert.rejects(google.save(googleBefore, fields), /changed/);
	await assert.rejects(outlook.remove(outlookBefore), /changed/);
	await assert.rejects(outlook.save(outlookBefore, { ...fields, company: "new" }), /changed/);
	assert.deepEqual(
		calls.map((c) => c.method),
		["GET", "GET", "GET", "GET", "PATCH"],
	);
});

it("rejects untrusted continuation links and pagination loops before another authenticated request", async (t) => {
	const links = [
		"https://graph.microsoft.com.attacker.example/v1.0/me/contacts",
		"http://graph.microsoft.com/v1.0/me/contacts",
		`${contacts}/other`,
		`${contacts}?$top=100`,
	];
	const calls = mock(
		t,
		...links.map((link) => ({ value: [contact], "@odata.nextLink": link })),
		{ nextPageToken: "again" },
		{ nextPageToken: "again" },
	);
	for (const _ of links) await assert.rejects(provider("outlook", token).list(), BookError);
	await assert.rejects(provider("google", token).list(), BookError);
	assert.equal(calls.length, links.length + 2);
	assert.ok(calls.every((c) => c.url.startsWith(contacts) || c.url.startsWith(people)));
});

it("fails closed on malformed pages, missing versions, network failures and cancellation without leaking data", async (t) => {
	mock(t, {}, { value: [{ id: "a" }] }, new Error(token), new Response(token, { status: 500 }), { value: [] });
	for (let i = 0; i < 5; i++) {
		const api = provider("outlook", token, i === 4 ? AbortSignal.abort(token) : undefined);
		await assert.rejects(api.list(), (err) => err instanceof BookError && !err.message.includes(token));
	}
});
