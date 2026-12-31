import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import { imapFailure } from "../process.ts";
import { ImportProgress, indexCounter } from "../progress.ts";
import { index, prepare } from "../sync.ts";

it("counts completed deliveries, not temporary files, and streams real Notmuch progress without paths", async () => {
	const root = await mkdtemp(join(tmpdir(), "mail-progress-"));
	try {
		const progress = new ImportProgress();
		await prepare(root);
		for (const folder of ["Inbox", "Archive/Private"])
			for (const sub of ["cur", "new", "tmp"]) await mkdir(join(root, "Maildir", folder, sub), { recursive: true });
		for (const [i, file] of ["Inbox/cur/one", "Archive/Private/new/two", "Inbox/tmp/partial"].entries())
			await writeFile(
				join(root, "Maildir", file),
				`From: Test <test@example.invalid>\nMessage-ID: <${i}@example.invalid>\nSubject: Private\n\nHello\n`,
			);
		await Promise.all([progress.measure(root), progress.measure(root)]);
		assert.equal(progress.snapshot().downloaded, 2);
		assert.equal(progress.snapshot().folders, 2);
		await writeFile(
			join(root, "Maildir/Inbox/new/late"),
			"From: Test <test@example.invalid>\nSubject: Private\nMessage-ID: <four@example.invalid>\n\nHello\n",
		);
		await progress.measure(root, true);
		assert.equal(progress.snapshot().downloaded, 3);
		await rm(join(root, "Maildir/Inbox/tmp/partial"));
		await index(root, undefined, progress.update);
		const snapshot = progress.snapshot();
		assert.equal(snapshot.processed, 3);
		assert.equal(snapshot.total, 3);
		assert.doesNotMatch(JSON.stringify(snapshot), /Private|Inbox|late/);
	} finally {
		await rm(root, { recursive: true, force: true });
	}
});
it("reads chunked progress and ignores long file names", () => {
	const reports: number[][] = [];
	const parse = indexCounter((n, m) => reports.push([n, m]));
	for (const part of ["Found 123 files\n1/1", `23: ${"x".repeat(8192)}`, "2: x\n2/123: path\n3: path\n"])
		parse(Buffer.from(part));
	assert.deepEqual(reports, [
		[1, 123],
		[2, 123],
		[3, 0],
	]);
});
it("explains IMAP problems without echoing server text", () => {
	const cases: [string, RegExp][] = [
		["getaddrinfo: Name or service not known", /DNS/],
		["SSL certificate error", /TLS/],
		["connection refused", /network/],
		["no mechanism", /XOAUTH2/],
		["AUTHENTICATE failed", /Outlook refused/],
		["UIDVALIDITY changed", /retained/],
	];
	for (const [problem, match] of cases) {
		const result = imapFailure(`${problem}: private@example.invalid`, { provider: "microsoft", mode: "automatic" });
		assert.match(result, match);
		assert.doesNotMatch(result, /private/);
	}
});

it("matches Gmail limits before generic login or network errors and gives the right retry action", () => {
	for (const provider of ["gmail-oauth", "gmail-password"] as const) {
		for (const [message, advice] of [
			["[ALERT] Account exceeded bandwidth limits", /limited downloads.*several days/],
			["[ALERT] Too many simultaneous connections. (Failure)", /IMAP connections.*Close other mail apps/],
			["Maximum number of connections exceeded", /IMAP connections/],
		] as const) {
			const stderr = `AUTHENTICATE returned an error: ${message}: private@example.invalid. Socket error`;
			const login = imapFailure(stderr, { provider, mode: "login" });
			const manual = imapFailure(stderr, { provider, mode: "manual" });
			const automatic = imapFailure(stderr, { provider, mode: "automatic" });
			for (const error of [login, manual, automatic]) {
				assert.match(error, advice);
				assert.doesNotMatch(error, /private|password|reconnect/i);
			}
			assert.match(login, /connecting again later/);
			assert.doesNotMatch(login, /automatic|refresh/i);
			assert.match(manual, /Refresh later/);
			assert.doesNotMatch(manual, /automatic/i);
			assert.match(automatic, /Automatic sync.*at least 15 minutes/);
		}
	}
	const denied = "LOGIN failed: [ALERT] Application-specific password required";
	assert.match(imapFailure(denied, { provider: "gmail-password", mode: "login" }), /Google app password/);
	assert.match(imapFailure(denied, { provider: "gmail-oauth", mode: "automatic" }), /reconnect with Google/);
	assert.doesNotMatch(imapFailure("Too many simultaneous connections", { provider: "other", mode: "login" }), /Gmail/);
});

it("reads live redraws, ignores growing denominators and keeps flags separate from uploads", () => {
	const job = new ImportProgress();
	const print = (part: string) => job.counters(Buffer.from(part));
	print("Maildir notice: private-path\r\n\rC: 0/1  B: 2/28  F: +0/0 *51/53 #0/0 -0/0  N: +2/2 *0/0 #0/0 -0/0");
	assert.deepEqual(job.snapshot().transfer, {
		stage: "Updating flags",
		uploaded: 0,
		flags: 51,
		received: 2,
		boxes: 2,
	});
	print("\rC: 0/1  B: 3/28  F: +8");
	print("55/856 *1908/1908 #0/0 -0/0  N: +2/2 *0/0 #0/0 -0/0");
	assert.deepEqual(job.snapshot().transfer, { stage: "Uploading", uploaded: 855, flags: 1908, received: 2, boxes: 3 });
	print("\r  \rChannels: 1    Boxes: 28    Far: +1908 *1908 #0 -0    Near: +2 *0 #0 -0\r\n");
	assert.deepEqual(job.snapshot().transfer, {
		stage: "Finishing sync",
		uploaded: 1908,
		flags: 1908,
		received: 2,
		boxes: 28,
	});
	assert.doesNotMatch(JSON.stringify(job.snapshot()), /private/);
});
