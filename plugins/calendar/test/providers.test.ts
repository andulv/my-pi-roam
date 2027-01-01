import assert from "node:assert/strict";
import { it, type TestContext } from "node:test";
import { CalendarError, type Fields } from "../model.ts";
import { provider } from "../providers.ts";

const primary = "https://www.googleapis.com/calendar/v3/calendars/primary/events";
const graph = "https://graph.microsoft.com/v1.0";
const calendar = `${graph}/me/calendar`;
const token = "secret-token";
const from = "2026-03-01T00:00:00Z";
const to = "2026-04-01T00:00:00Z";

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

const fields: Fields = {
	title: "Breakfast",
	location: "Cafe",
	notes: "A & B",
	start: "2026-03-08T01:30",
	end: "2026-03-08T03:30",
	zone: "America/New_York",
	allDay: false,
	repeat: "none",
	until: "",
};
const days = { ...fields, allDay: true, start: "2026-03-07", end: "2026-03-09", zone: "UTC" };
const google = {
	id: "evt1",
	etag: '"g1"',
	summary: fields.title,
	status: "confirmed",
	eventType: "default",
	organizer: { self: true },
	htmlLink: "https://calendar.google.com/calendar/event?eid=abc",
	location: fields.location,
	description: "A &amp; B",
	start: { dateTime: "2026-03-08T01:30:00-05:00", timeZone: fields.zone },
	end: { dateTime: "2026-03-08T03:30:00-04:00", timeZone: fields.zone },
	reminders: { useDefault: true },
	attachments: [{ fileUrl: "https://example.com/" }],
};
const googleBefore = {
	id: google.id,
	version: google.etag,
	fields,
	link: google.htmlLink,
	attendees: [],
	readonlyReason: "",
};
const outlook = {
	id: "AAM/1+=",
	"@odata.etag": 'W/"a"',
	changeKey: "a",
	subject: fields.title,
	isOrganizer: true,
	isCancelled: false,
	type: "singleInstance",
	isOnlineMeeting: false,
	isAllDay: false,
	attendees: [],
	seriesMasterId: null,
	recurrence: null,
	webLink: "https://outlook.office365.com/owa/?itemid=AAM1",
	location: { displayName: fields.location },
	body: {
		contentType: "html",
		content: "<html><head><style>p { color:red }</style></head><body>A &amp; B</body></html>",
	},
	start: { dateTime: "2026-03-08T06:30:00.0000000", timeZone: "UTC" },
	end: { dateTime: "2026-03-08T07:30:00.0000000", timeZone: "UTC" },
	originalStartTimeZone: "Eastern Standard Time",
	categories: ["Business"],
};
const utc = { ...fields, start: "2026-03-08T06:30", end: "2026-03-08T07:30", zone: "UTC" };
const outlookBefore = {
	id: outlook.id,
	version: outlook["@odata.etag"],
	fields: utc,
	link: outlook.webLink,
	attendees: [],
	readonlyReason: "",
};

it("expands Google primary events within the requested instants and follows opaque tokens only at Google", async (t) => {
	const nextPageToken = "https://evil.example/?q=&&singleEvents=false#/+";
	const calls = mock(
		t,
		{ items: [google, { status: "cancelled" }], nextPageToken },
		{ items: [google, { ...google, id: "days", start: { date: days.start }, end: { date: days.end } }] },
	);
	const results = await provider("google", token).list(from, to);
	assert.deepEqual(results, [googleBefore, { ...googleBefore, id: "days", fields: days }]);
	const url = new URL(calls[0].url);
	assert.equal(url.origin + url.pathname, primary);
	assert.equal(url.searchParams.get("timeMin"), from);
	assert.equal(url.searchParams.get("timeMax"), to);
	assert.equal(url.searchParams.get("singleEvents"), "true");
	url.searchParams.set("pageToken", nextPageToken);
	assert.equal(calls[1].url, url.href);
	for (const call of calls) {
		assert.equal(call.redirect, "error");
		assert.equal(call.headers.get("authorization"), `Bearer ${token}`);
	}
});

it("uses Outlook's default calendarView and intact nextLink, preserving floating dates and UTC timed values", async (t) => {
	const next = `${graph}/users/user-id/calendar/calendarView?$skiptoken=A%2bB%3D`;
	const day = {
		...outlook,
		id: "days",
		isAllDay: true,
		start: { dateTime: `${days.start}T00:00:00.0000000`, timeZone: "UTC" },
		end: { dateTime: `${days.end}T00:00:00.0000000`, timeZone: "UTC" },
	};
	const calls = mock(t, { value: [], "@odata.nextLink": next }, { value: [{ isCancelled: true }, outlook, day] });
	assert.deepEqual(await provider("outlook", token).list(from, to), [
		outlookBefore,
		{ ...outlookBefore, id: "days", fields: days },
	]);
	const url = new URL(calls[0].url);
	assert.equal(url.origin + url.pathname, `${calendar}/calendarView`);
	assert.equal(url.searchParams.get("startDateTime"), from);
	assert.equal(url.searchParams.get("endDateTime"), to);
	assert.equal(calls[1].url, next);
	for (const call of calls) {
		assert.equal(call.redirect, "error");
		assert.equal(call.headers.get("authorization"), `Bearer ${token}`);
		assert.equal(call.headers.get("prefer"), 'outlook.timezone="UTC"');
	}
});

it("sends only appointment data on create, converting timed Outlook writes to UTC across DST", async (t) => {
	const calls = mock(t, google, Response.json(outlook, { status: 201 }));
	assert.deepEqual(await provider("google", token).save(null, fields), googleBefore);
	assert.deepEqual(await provider("outlook", token).save(null, fields), outlookBefore);
	assert.deepEqual(
		calls.map((c) => [c.method, c.url]),
		[
			["POST", `${primary}?sendUpdates=none`],
			["POST", `${calendar}/events`],
		],
	);
	assert.deepEqual(await calls[0].json(), {
		summary: fields.title,
		location: fields.location,
		description: google.description,
		start: google.start,
		end: google.end,
	});
	assert.deepEqual(await calls[1].json(), {
		subject: fields.title,
		location: outlook.location,
		body: { contentType: "text", content: fields.notes },
		isAllDay: false,
		start: { dateTime: `${utc.start}:00`, timeZone: "UTC" },
		end: { dateTime: `${utc.end}:00`, timeZone: "UTC" },
	});
});

it("uses exclusive all-day ends, including Google's nested PATCH reset and Outlook midnight", async (t) => {
	const start = { date: days.start };
	const end = { date: days.end };
	const allDay = {
		start: { dateTime: `${days.start}T00:00:00`, timeZone: "UTC" },
		end: { dateTime: `${days.end}T00:00:00`, timeZone: "UTC" },
		isAllDay: true,
	};
	const calls = mock(t, google, { ...google, start, end }, outlook, { ...outlook, ...allDay });
	assert.deepEqual((await provider("google", token).save(googleBefore, days)).fields, days);
	assert.deepEqual((await provider("outlook", token).save(outlookBefore, days)).fields, days);
	assert.deepEqual(await calls[1].json(), {
		start: { ...start, dateTime: null, timeZone: null },
		end: { ...end, dateTime: null, timeZone: null },
	});
	assert.deepEqual(await calls[3].json(), allDay);
});

it("preflights every write, patches only changed fields and conditionally deletes without inviting anyone", async (t) => {
	const rich = { ...google, description: "<b>A</b> &amp; B" };
	const changed = { ...rich, etag: '"g2"', summary: "Lunch" };
	const updated = { ...outlook, "@odata.etag": 'W/"b"', subject: "Lunch" };
	const calls = mock(
		t,
		rich,
		rich,
		changed,
		changed,
		new Response(null, { status: 204 }),
		outlook,
		updated,
		updated,
		new Response(null, { status: 204 }),
	);
	const g = provider("google", token);
	const o = provider("outlook", token);
	assert.deepEqual(await g.save(googleBefore, fields), googleBefore);
	const saved = await g.save(googleBefore, { ...fields, title: "Lunch" });
	assert.equal(saved.version, changed.etag);
	await g.remove(saved);
	const saved2 = await o.save(outlookBefore, { ...utc, title: "Lunch" });
	assert.equal(saved2.version, updated["@odata.etag"]);
	await o.remove(saved2);
	assert.deepEqual(
		calls.map((c) => c.method),
		["GET", "GET", "PATCH", "GET", "DELETE", "GET", "PATCH", "GET", "DELETE"],
	);
	assert.deepEqual(await calls[2].json(), { summary: "Lunch" });
	assert.deepEqual(await calls[6].json(), { subject: "Lunch" });
	for (const i of [2, 4]) assert.equal(calls[i].url, `${primary}/${google.id}?sendUpdates=none`);
	for (const call of calls.slice(5)) assert.equal(call.url, `${calendar}/events/AAM%2F1%2B%3D`);
	assert.deepEqual(
		[2, 4, 6, 8].map((i) => calls[i].headers.get("if-match")),
		[google.etag, changed.etag, outlookBefore.version, saved2.version],
	);
});

it("never writes a series, meeting, hidden attendee list, invitation or special event, even after a solo snapshot", async (t) => {
	const items = [
		{ attendees: [{ email: "guest@example.com" }] },
		{ attendees: [{}] },
		{ attendeesOmitted: true },
		{ organizer: {} },
		{ conferenceData: {} },
		{ hangoutLink: "https://meet.google.com/" },
		{ eventType: "focusTime" },
		{ locked: true },
		{ recurringEventId: "root" },
		{ recurrence: ["RRULE:FREQ=WEEKLY"] },
		{ originalStartTime: google.start },
	].map((flags, i) => ({ ...google, id: `g${i}`, ...flags }));
	const value = [
		{ attendees: [{ emailAddress: { address: "guest@example.com" } }] },
		{ attendees: undefined },
		{ isOrganizer: false },
		{ responseStatus: { response: "accepted" } },
		{ isDraft: true },
		{ hideAttendees: true },
		{ isOnlineMeeting: true },
		{ onlineMeeting: {} },
		{ type: "exception" },
		{ type: "occurrence" },
		{ type: "seriesMaster" },
		{ seriesMasterId: "root" },
		{ recurrence: {} },
		{ showAs: "oof" },
	].map((flags, i) => ({ ...outlook, id: `o${i}`, ...flags }));
	const calls = mock(
		t,
		{ items },
		...items.flatMap((item) => [item, item]),
		{ value },
		...value.flatMap((item) => [item, item]),
	);
	for (const which of ["google", "outlook"] as const) {
		const api = provider(which, token);
		const listed = await api.list(from, to);
		assert.deepEqual(listed[0].attendees, ["guest@example.com"]);
		for (const item of listed) {
			assert.ok(item.readonlyReason);
			await assert.rejects(api.remove(item), /read-only/);
			const before = { ...item, attendees: [], readonlyReason: "" };
			await assert.rejects(api.save(before, { ...before.fields, title: "Never" }), /read-only/);
			await assert.rejects(api.remove(before), /read-only/);
		}
		await assert.rejects(api.save(null, { ...fields, repeat: "weekly", until: "2026-06-01" }), /recurring/);
	}
	assert.equal(calls.length, 2 + 2 * (items.length + value.length));
	assert.ok(calls.every((c) => c.method === "GET"));
});

it("returns text only and safe provider links; doesn't flatten rich notes or multiple locations", async (t) => {
	const html =
		"<p>Hi &amp; bye</p><div><img src='foo'><script>secret()</script><a href='javascript:alert(1)'>Link</a></div>";
	const g = { ...google, description: html, htmlLink: "javascript:alert(1)" };
	const o = {
		...outlook,
		body: { contentType: "HTML", content: html },
		webLink: "https://outlook.office.com@other.example/path",
		locations: [{ displayName: "Cafe" }, { displayName: "Park" }],
	};
	const detailed = { ...outlook, location: { displayName: "Cafe", address: { city: "Portland" } } };
	const calls = mock(t, { items: [g] }, g, { value: [o] }, o, o, detailed);
	for (const which of ["google", "outlook"] as const) {
		const api = provider(which, token);
		const [event] = await api.list(from, to);
		assert.equal(event.link, "");
		assert.equal(event.fields.notes, "Hi & bye\nLink");
		await assert.rejects(api.save(event, { ...event.fields, notes: "New" }), /formatted/);
		if (which === "outlook") {
			await assert.rejects(api.save(event, { ...event.fields, location: "Home" }), /multiple locations/);
			await assert.rejects(api.save(event, { ...event.fields, location: "Home" }), /detailed locations/);
		}
	}
	assert.ok(calls.every((c) => c.method === "GET"));
});

it("keeps later fall-back instants in UTC and makes sub-minute, zero-duration and oversized events read-only", async (t) => {
	const repeated = {
		...google,
		start: { dateTime: "2026-11-01T01:45:00-04:00", timeZone: fields.zone },
		end: { dateTime: "2026-11-01T01:15:00-05:00", timeZone: fields.zone },
	};
	const calls = mock(
		t,
		{ items: [repeated, { ...google, id: "long", description: "a".repeat(40000) }] },
		{
			value: [
				{ ...outlook, subject: null, end: outlook.start },
				{ ...outlook, id: "seconds", end: { ...outlook.end, dateTime: "2026-03-08T06:30:15" } },
			],
		},
	);
	const g = provider("google", token);
	const [fold, long] = await g.list("2026-01-01T00:00:00Z", "2027-01-01T00:00:00Z");
	assert.deepEqual(fold.fields, { ...fields, zone: "UTC", start: "2026-11-01T05:45", end: "2026-11-01T06:15" });
	assert.ok(long.readonlyReason);
	assert.equal(long.fields.notes.length, 32768);
	const [zero, partial] = await provider("outlook", token).list(from, to);
	assert.equal(zero.fields.title, "(Untitled)");
	assert.equal(zero.fields.end, "2026-03-08T06:31");
	assert.ok(zero.readonlyReason && partial.readonlyReason);
	await assert.rejects(g.save(null, { ...fields, start: "2026-03-08T02:30" }), CalendarError);
	assert.equal(calls.length, 2);
});

it("does not overwrite stale or canceled events or retry conflicts after preflight", async (t) => {
	const calls = mock(
		t,
		{ ...google, etag: '"other"' },
		{ status: "cancelled" },
		outlook,
		new Response(null, { status: 412 }),
		google,
		new Response(null, { status: 409 }),
	);
	const g = provider("google", token);
	const o = provider("outlook", token);
	await assert.rejects(g.remove(googleBefore), /changed/);
	await assert.rejects(g.save(googleBefore, fields), /changed/);
	await assert.rejects(o.save(outlookBefore, { ...utc, location: "Home" }), /changed/);
	await assert.rejects(g.remove(googleBefore), /changed/);
	assert.deepEqual(
		calls.map((c) => c.method),
		["GET", "GET", "GET", "PATCH", "GET", "DELETE"],
	);
});

it("never forwards credentials to untrusted links, redirects or other paths; stops pagination loops", async (t) => {
	const links = [
		"https://graph.microsoft.com.example/v1.0/me/calendar/calendarView",
		"http://graph.microsoft.com/v1.0/me/calendarView",
		"https://user@graph.microsoft.com/v1.0/me/calendarView",
		`${calendar}/events`,
		`${calendar}/calendarView#bad`,
		`${graph}/me/messages`,
	];
	const page = { items: [], nextPageToken: "loop" };
	const calls = mock(t, ...links.map((link) => ({ value: [], "@odata.nextLink": link })), page, page);
	for (const _ of links) await assert.rejects(provider("outlook", token).list(from, to), CalendarError);
	const g = provider("google", token);
	await assert.rejects(g.list(from, to), CalendarError);
	await assert.rejects(g.remove({ ...googleBefore, id: "../other" }), CalendarError);
	assert.equal(calls.length, links.length + 2);
	assert.ok(
		calls.every(
			(c) => c.redirect === "error" && (c.url.startsWith(primary) || c.url.startsWith(`${calendar}/calendarView`)),
		),
	);
});

it("fails safely on missing pages, malformed data, wildcard etags, canceled requests and server errors", async (t) => {
	const replies = [
		{},
		{ items: [{ ...google, etag: "*" }] },
		{ items: [{ ...google, etag: undefined }] },
		{ items: [{ ...google, start: { dateTime: token } }] },
		new Error(token),
		new Response(token, { status: 403 }),
		new Response(token, { status: 500 }),
		{ items: [] },
	];
	mock(t, ...replies);
	for (const i of replies.keys()) {
		const api = provider("google", token, i === replies.length - 1 ? AbortSignal.abort(token) : undefined);
		await assert.rejects(api.list(from, to), (err) => err instanceof CalendarError && !err.message.includes(token));
	}
});
