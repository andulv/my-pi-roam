import assert from "node:assert/strict";
import { it } from "node:test";
import ICAL from "ical.js";
import { encodeEvents, parseEvents } from "../ics.ts";
import { blank, CalendarError, type Fields } from "../model.ts";

const zone = "America/New_York";
const timed = "DTSTART;TZID=America/New_York:20250302T090000\nDTEND;TZID=America/New_York:20250302T100000";
function calendar(...events: string[]) {
	return [
		"BEGIN:VCALENDAR",
		"VERSION:2.0",
		"PRODID:-//Example//EN",
		...events.map((e) => `BEGIN:VEVENT\n${e}\nEND:VEVENT`),
		"END:VCALENDAR",
	].join("\n");
}
function parse(...events: string[]) {
	return parseEvents(calendar(...events), zone);
}
function exportFile(...items: Fields[]) {
	return encodeEvents(items.map((fields, i) => ({ id: `local-${i}`, fields })));
}

it("reads folded and escaped text, making a passive copy of a meeting", (t) => {
	t.mock.method(globalThis, "fetch", () => assert.fail("unexpected remote resource request"));
	const input = calendar(
		[
			timed,
			"SUMMARY:Meeting\\, review\\; ",
			" and next steps",
			"LOCATION:Building \\\\ room 5",
			"DESCRIPTION:Two\\nlines",
			"ORGANIZER:mailto:a@example.org",
			"ATTENDEE;RSVP=TRUE:mailto:b@example.org",
			"ATTACH:https://example.org/file",
			"BEGIN:VALARM",
			"ACTION:AUDIO",
			"ATTACH:https://example.org/alert",
			"TRIGGER:-PT5M",
			"END:VALARM",
		].join("\n"),
	).replace("VERSION:2.0", "VERSION:2.0\nMETHOD:REQUEST");
	const items = parseEvents(`\ufeff${input.replaceAll("\n", "\r\n")}`, "Asia/Tokyo");
	assert.deepEqual(items, [
		{
			...blank("2025-03-02", zone),
			title: "Meeting, review; and next steps",
			location: "Building \\ room 5",
			notes: "Two\nlines",
		},
	]);
	assert.doesNotMatch(exportFile(...items), /METHOD|ATTENDEE|ORGANIZER|ATTACH|VALARM|example.org/);
});

it("keeps UTC as UTC, assigns floating times to the default zone and converts explicit end zones", () => {
	const [utc, floating, mixed] = parse(
		"DTSTART:20250404T213000Z\nDTEND:20250405T003000Z",
		"DTSTART:20250404T233000\nDURATION:PT1H30M",
		"DTSTART;TZID=Europe/Paris:20250404T220000\nDTEND:20250404T220000Z",
	);
	assert.deepEqual([utc.zone, utc.start, utc.end], ["UTC", "2025-04-04T21:30", "2025-04-05T00:30"]);
	assert.deepEqual([floating.zone, floating.start, floating.end], [zone, "2025-04-04T23:30", "2025-04-05T01:00"]);
	assert.deepEqual([mixed.zone, mixed.end], ["Europe/Paris", "2025-04-05T00:00"]);
	assert.match(exportFile(utc), /DTSTART:20250404T213000Z\r\nDTEND:20250405T003000Z/);
});

it("uses exclusive all-day ends, including implicit one-day appointments, and inclusive repeat dates", () => {
	const rows = parse(
		"DTSTART;VALUE=DATE:20241231",
		"DTSTART;VALUE=DATE:20250308\nDTEND;VALUE=DATE:20250311\nRRULE:FREQ=YEARLY;UNTIL=20270308",
		"DTSTART;VALUE=DATE:20240228\nDURATION:P2D",
	);
	assert.deepEqual(
		rows.map((f) => [f.allDay, f.start, f.end, f.repeat, f.until]),
		[
			[true, "2024-12-31", "2025-01-01", "none", ""],
			[true, "2025-03-08", "2025-03-11", "yearly", "2027-03-08"],
			[true, "2024-02-28", "2024-03-01", "none", ""],
		],
	);
	const file = exportFile(...rows);
	assert.match(file, /DTEND;VALUE=DATE:20250311\r\nRRULE:FREQ=YEARLY;UNTIL=20270308/);
	assert.doesNotMatch(file, /TZID/);
	assert.deepEqual(parseEvents(file, zone), rows);
});

it("turns finite COUNT into an inclusive bound, skipping missing dates and local times", () => {
	const rows = parse(
		`${timed}\nRRULE:FREQ=WEEKLY;WKST=MO;INTERVAL=1;BYDAY=SU;COUNT=3`,
		"DTSTART;VALUE=DATE:20250131\nRRULE:FREQ=MONTHLY;COUNT=3",
		"DTSTART;TZID=America/New_York:20250308T023000\nDURATION:PT30M\nRRULE:FREQ=DAILY;COUNT=2",
	);
	assert.deepEqual(
		rows.map((f) => [f.repeat, f.until]),
		[
			["weekly", "2025-03-16"],
			["monthly", "2025-05-31"],
			["daily", "2025-03-10"],
		],
	);
});

it("takes UNTIL at the start instant inclusively, adjusting for DST and for dates east of UTC", () => {
	const rows = parse(
		`${timed}\nRRULE:FREQ=DAILY;UNTIL=20250309T130000Z`,
		`${timed}\nRRULE:FREQ=DAILY;UNTIL=20250309T125959Z`,
		"DTSTART;TZID=Asia/Tokyo:20250302T083000\nDURATION:PT1H\nRRULE:FREQ=DAILY;UNTIL=20250303T233000Z",
		"DTSTART:20250302T120000\nDURATION:PT1H\nRRULE:FREQ=DAILY;UNTIL=20250308T120000",
	);
	assert.deepEqual(
		rows.map((f) => f.until),
		["2025-03-09", "2025-03-08", "2025-03-04", "2025-03-08"],
	);
});

it("exports one wall-clock rule with a shared zone definition readable across DST by ical.js", () => {
	const series: Fields = { ...blank("2025-03-02", zone), title: "Sunday", repeat: "weekly", until: "2025-03-16" };
	const other = { ...blank("2025-12-02", zone), title: "Coffee" };
	const file = exportFile(series, other);
	assert.equal(file.match(/BEGIN:VTIMEZONE/g)?.length, 1);
	assert.equal(file.match(/BEGIN:VEVENT/g)?.length, 2);
	assert.match(file, /DTSTART;TZID=America\/New_York:20250302T090000/);
	assert.match(file, /RRULE:FREQ=WEEKLY;UNTIL=20250317T035959Z/);
	const root = new ICAL.Component(ICAL.parse(file));
	const event = new ICAL.Event(root.getFirstSubcomponent("vevent")!);
	const iterator = event.iterator();
	const instants = [0, 1, 2].map(() => iterator.next()!.toJSDate().toISOString());
	assert.deepEqual(instants, ["2025-03-02T14:00:00.000Z", "2025-03-09T13:00:00.000Z", "2025-03-16T13:00:00.000Z"]);
	assert.ok(!iterator.next());
	assert.deepEqual(parseEvents(file, "UTC"), [series, other]);
});

it("folds Unicode and escapes TEXT and identifiers without injecting content lines", () => {
	const f = {
		...blank("2025-01-01", "UTC"),
		title: "🙂; x, y ".repeat(30),
		location: "a\\b",
		notes: "Hello\r\nEND:VEVENT\nBEGIN:VALARM\rACTION:DISPLAY",
	};
	const file = encodeEvents([{ id: "id\r\nATTENDEE:evil", fields: f }]);
	assert.match(file, /DTSTAMP:\d{8}T\d{6}Z\r\n/);
	assert.match(file, /\r\n /);
	assert.doesNotMatch(file, /\r(?!\n)|(?<!\r)\n|\r\n(?:BEGIN:VALARM|ACTION:|ATTENDEE:)/);
	assert.deepEqual(parseEvents(file, zone), [{ ...f, notes: f.notes.replaceAll("\r", "") }]);
});

it("rejects whole batches with unbounded, complex or altered repeats", () => {
	for (const unsupported of [
		"RRULE:FREQ=DAILY",
		"RRULE:FREQ=MONTHLY;BYDAY=2MO;COUNT=2",
		"RRULE:FREQ=WEEKLY;COUNT=2;BYDAY=MO,SU",
		"RRULE:FREQ=WEEKLY;COUNT=2;BYDAY=MO",
		"RRULE:FREQ=DAILY;INTERVAL=2;COUNT=2",
		"RRULE:FREQ=DAILY;COUNT=2;COUNT=1",
		"RRULE:FREQ=DAILY;COUNT=10001",
		"RRULE:FREQ=DAILY;COUNT=2;UNTIL=20250404T090000Z",
		"RRULE:FREQ=DAILY;COUNT=3\nRRULE:FREQ=YEARLY;COUNT=3",
		"RECURRENCE-ID:20251201T090000Z",
		"EXDATE:20251201T090000Z",
		"RDATE:20251201T090000Z",
		"EXRULE:FREQ=DAILY",
	]) {
		assert.throws(
			() => parse(timed, `${timed}\n${unsupported}`),
			(e) => e instanceof CalendarError && /repeat|COUNT|RRULE/.test(e.message),
			unsupported,
		);
	}
});

it("doesn't guess at malformed dates, time zones, precision, ambiguous conversions or missing ends", () => {
	for (const invalid of [
		"SUMMARY:missing",
		"DTSTART:20250101T090000Z",
		"DTSTART:20250101T090001Z\nDURATION:PT1H",
		"DTSTART:20250101T090000+0200\nDURATION:PT1H",
		"DTSTART;VALUE=DATE:20250101T090000Z",
		"DTSTART;TZID=Unknown/Zone:20250101T090000\nDURATION:PT1H",
		"DTSTART;TZID=America/New_York:20250101T090000Z\nDURATION:PT1H",
		"DTSTART:20250309T023000\nDURATION:PT30M",
		"DTSTART:20251102T003000\nDURATION:PT2H",
		"DTSTART;VALUE=DATE:20250229",
		"DTSTART;VALUE=DATE:20250220\nDTEND:20250221T000000",
		`${timed}\nDURATION:PT1H`,
		`${timed}\nSUMMARY:${"x".repeat(1025)}`,
	])
		assert.throws(() => parse(timed, invalid), CalendarError, invalid);
});

it("bounds imports by UTF-8 bytes and appointment count and keeps raw parser errors private", () => {
	assert.throws(() => parseEvents("é".repeat(1024 * 1024 + 1), zone), /2 MiB/);
	assert.throws(() => parse(...Array(2001).fill("DTSTART;VALUE=DATE:20250101")), /2,000/);
	for (const file of [
		"",
		calendar(),
		"BEGIN:VCALENDAR\nprivate-invalid\nEND:VCALENDAR",
		"BEGIN:VCARD\nEND:VCARD",
		calendar(timed).replace("END:VEVENT", "END:VALARM"),
		calendar(`${timed}\nBEGIN:VEVENT\n${timed}\nEND:VEVENT`),
	])
		assert.throws(
			() => parseEvents(file, zone),
			(e) => e instanceof CalendarError && !e.message.includes("private-invalid"),
		);
});
