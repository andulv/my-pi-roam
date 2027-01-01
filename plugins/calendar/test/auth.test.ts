import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, randomUUID, sign } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { it } from "node:test";
import { BACKGROUND_CONTEXT as ctx, until, Workspace } from "@earendil-works/pi-roam/v1";
import { type AttemptId, CredentialSignIn } from "@earendil-works/pi-roam/v1/auth";
import { FileVaultKind } from "@earendil-works/pi-roam/v1/secrets";
import { OneThing } from "@earendil-works/pi-roam/v1/server";
import { owner, person, testServer, thingsStore, within } from "@earendil-works/pi-roam/v1/testing";
import { Registration } from "catherder-google-auth/contract";
import { MicrosoftApp } from "catherder-imap-mailboxes/contract";
import { Calendar, type Query } from "../contract.ts";

import { stage } from "./stage.ts";

const google = "openid email https://www.googleapis.com/auth/calendar.events.owned";
const outlook = "openid profile email offline_access https://graph.microsoft.com/Calendars.ReadWrite";
const microsoft = "https://login.microsoftonline.com";
const email = "alex@example.invalid";
const privateData = /fixture-|client_secret|code_verifier/;
const range = { from: "2026-07-01", to: "2026-08-01", zone: "UTC" };
const query: Query = { ...range, query: "" };

it("binds consent to one calendar and identity, checks registration revisions and rotates vault grants", async (t) => {
	const plugins = await stage(t);
	const server = await testServer({ plugins }, ctx);
	const real = globalThis.fetch;
	t.after(async () => {
		globalThis.fetch = real;
		await server.close(ctx);
	});
	const store = await thingsStore(server.host, ctx);
	const workspace = store.pi;
	const sam = await person(server, { name: "Sam", in: [workspace], role: "viewer" }, ctx);
	const client = await server.client(sam, ctx);
	const site = await owner(server, ctx);
	const other = await server.client(site, ctx);
	const place = other.hold(Workspace, { workspace }, ctx);
	await until(place.state, () => !!place.makeThing, within("make", ctx));
	const app = await server.host.root(async (c) => {
		await until((await c.get(OneThing, { kind: FileVaultKind.name })).thing, Boolean, within("vault", c));
		return until((await c.get(OneThing, { kind: MicrosoftApp.name })).thing, Boolean, within("app", c));
	}, ctx);
	// A different person's app update must invalidate the grant without superseding the pending sign-in.
	const otherAuth = other.hold(CredentialSignIn, {}, ctx);
	const ms = other.hold(MicrosoftApp.contract, { workspace, thing: app }, ctx);
	await until(ms.state, () => !!ms.setClient, within("Microsoft app", ctx));
	const auth = client.hold(CredentialSignIn, {}, ctx);
	const callback = `http://127.0.0.1:${server.port}/x/pi.auth/callback`;
	const id = randomUUID(),
		tid = randomUUID(),
		googleId = "calendar.apps.googleusercontent.com";
	let subject = randomUUID(),
		page = new URLSearchParams(),
		wrongScope = false;
	const renewals: string[] = [];
	const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
	const header = { kid: "fixture-key", alg: "RS256" };
	const encode = (data: unknown) => Buffer.from(JSON.stringify(data)).toString("base64url");
	globalThis.fetch = async (input, init) => {
		const url = new URL(input instanceof Request ? input.url : input);
		assert.equal(init?.redirect, "error");
		if (
			url.href === "https://www.googleapis.com/oauth2/v3/certs" ||
			url.href === `${microsoft}/common/discovery/v2.0/keys`
		) {
			return Response.json({
				keys: [
					{
						...publicKey.export({ format: "jwk" }),
						...header,
						use: "sig",
						issuer: `${microsoft}/{tenantid}/v2.0`,
					},
				],
			});
		}
		const endpoint = url.origin + url.pathname;
		const bearer = renewals.length ? "Bearer fixture-renewed" : "Bearer fixture-access";
		if (endpoint === "https://www.googleapis.com/calendar/v3/calendars/primary/events") {
			assert.equal(new Headers(init?.headers).get("Authorization"), bearer);
			return Response.json({
				timeZone: "UTC",
				items: [
					{
						id: "app01",
						etag: '"g1"',
						summary: "Lunch",
						status: "confirmed",
						eventType: "default",
						organizer: { self: true },
						start: { dateTime: "2026-07-15T12:00:00Z", timeZone: "UTC" },
						end: { dateTime: "2026-07-15T13:00:00Z", timeZone: "UTC" },
					},
				],
			});
		}
		if (endpoint === "https://graph.microsoft.com/v1.0/me/calendar/calendarView") {
			assert.equal(new Headers(init?.headers).get("Authorization"), bearer);
			return Response.json({
				value: [
					{
						id: "ms-1",
						changeKey: "a",
						"@odata.etag": 'W/"a"',
						subject: "Lunch",
						type: "singleInstance",
						isOrganizer: true,
						isCancelled: false,
						isAllDay: false,
						isOnlineMeeting: false,
						attendees: [],
						start: { dateTime: "2026-07-15T12:00:00.0000000", timeZone: "UTC" },
						end: { dateTime: "2026-07-15T13:00:00.0000000", timeZone: "UTC" },
					},
				],
			});
		}
		const isGoogle = url.href === "https://oauth2.googleapis.com/token";
		if (!isGoogle) assert.equal(url.href, `${microsoft}/common/oauth2/v2.0/token`);
		const form = init?.body as URLSearchParams;
		const aud = isGoogle ? googleId : id;
		assert.equal(form.get("client_id"), aud);
		assert.equal(form.get("client_secret"), "fixture-secret");
		const scope = page.get("scope");
		if (!isGoogle) assert.equal(form.get("scope"), scope);
		const renewing = form.get("grant_type") === "refresh_token";
		const contactsOnly = isGoogle ? "openid email https://www.googleapis.com/auth/contacts" : "Contacts.ReadWrite";
		const token = {
			expires_in: 3600,
			token_type: "Bearer",
			access_token: renewing ? "fixture-renewed" : "fixture-access",
			scope: wrongScope ? contactsOnly : renewing && !isGoogle ? "Calendars.ReadWrite" : scope,
		};
		if (renewing) {
			renewals.push(form.get("refresh_token")!);
			if (renewals.length > 2)
				return Response.json({ error: "invalid_grant", error_description: "fixture-private" }, { status: 400 });
			return Response.json({ ...token, refresh_token: "fixture-rotated" });
		}
		assert.equal(form.get("redirect_uri"), callback);
		assert.equal(form.get("code"), "fixture-code");
		assert.equal(
			createHash("sha256").update(form.get("code_verifier")!).digest("base64url"),
			page.get("code_challenge"),
		);
		const claims = {
			iss: isGoogle ? "https://accounts.google.com" : `${microsoft}/${tid}/v2.0`,
			aud,
			sub: subject,
			oid: subject,
			tid,
			email,
			email_verified: true,
			nonce: page.get("nonce"),
			exp: Date.now() / 1000 + 300,
		};
		const jwt = `${encode(header)}.${encode(claims)}`;
		return Response.json({
			...token,
			refresh_token: "fixture-refresh",
			id_token: `${jwt}.${sign("RSA-SHA256", Buffer.from(jwt), privateKey).toString("base64url")}`,
		});
	};
	async function approve(attempt: AttemptId, expected: string, ref = auth) {
		const asking = await until(
			ref.attempt,
			(a) => a?.attempt === attempt && (a.status === "ended" || (a.status === "working" && !!a.notices.length)),
			within("authorize", ctx),
		);
		assert.ok(asking?.status === "working", JSON.stringify(asking));
		const notice = asking.notices.find((n) => n.type === "auth_url");
		assert.ok(notice?.type === "auth_url");
		assert.doesNotMatch(notice.url, privateData);
		page = new URL(notice.url).searchParams;
		assert.equal(page.get("scope"), expected);
		assert.equal(page.get("redirect_uri"), callback);
		assert.equal(page.get("code_challenge_method"), "S256");
		assert.ok(page.get("state") && page.get("nonce"));
		const back = new URL(callback);
		back.search = new URLSearchParams({ state: page.get("state")!, code: "fixture-code" }).toString();
		assert.equal((await real(back, { redirect: "error" })).status, 200);
		const ended = await until(
			ref.attempt,
			(a) => a?.status === "done" || a?.status === "ended",
			within("consent", ctx),
		);
		assert.doesNotMatch(JSON.stringify(ended), privateData);
		assert.equal(ended?.status, wrongScope ? "ended" : "done", JSON.stringify(ended));
		return attempt;
	}
	const saveMicrosoft = async () => {
		const attempt = await approve(await ms.startCheck!({ id }, ctx), "openid", otherAuth);
		assert.equal((await ms.setClient!({ id, attempt, secret: Buffer.from("fixture-secret") }, ctx)).error, "");
	};
	const makeGoogle = async (agentMarked: boolean) => {
		const { thing } = await place.makeThing!(
			{ kind: Registration.name, name: agentMarked ? "Agent" : "People", input: {} },
			ctx,
		);
		const ref = other.hold(Registration.contract, { workspace, thing }, ctx);
		await until(ref.state, () => !!ref.setClient, within("Google app", ctx));
		const save = async () => {
			const web = {
				client_id: agentMarked ? `agent-${googleId}` : googleId,
				client_secret: "fixture-secret",
				redirect_uris: [callback],
			};
			assert.equal(
				(await ref.setClient!({ file: Buffer.from(JSON.stringify({ web })), agentMarked }, ctx)).error,
				"",
			);
		};
		await save();
		return { thing, save };
	};
	await makeGoogle(true);
	const { thing: registration, save: saveGoogle } = await makeGoogle(false);
	await saveMicrosoft();
	for (const provider of ["google", "outlook"] as const) {
		renewals.length = 0;
		const { thing } = await place.makeThing!({ kind: Calendar.name, name: provider, input: { provider } }, ctx);
		const role = (role: "admin" | "viewer") =>
			store.setRole(
				{
					workspace,
					thing,
					party: { kind: "person", person: sam.person },
					role,
					source: { kind: "manual" },
					by: { kind: "person", person: site.person },
				},
				ctx,
			);
		await role("admin");
		const calendar = client.hold(Calendar.contract, { workspace, thing }, ctx);
		await until(calendar.state, () => !!calendar.startSignIn, within("calendar", ctx));
		assert.equal((await calendar.list!(query, ctx)).setup, provider);
		assert.deepEqual((await calendar.registrations!({}, ctx)).choices, [{ id: registration, name: "People" }]);
		const start = async () =>
			approve(
				await calendar.startSignIn!({ provider, registration, email }, ctx),
				provider === "google" ? google : outlook,
			);
		const finish = async (attempt: AttemptId) =>
			calendar.finishSignIn!({ ...range, attempt, source: (await calendar.list!(query, ctx)).source }, ctx);
		wrongScope = true;
		await start();
		wrongScope = false;
		const stale = await start();
		await (provider === "google" ? saveGoogle() : saveMicrosoft());
		assert.match((await finish(stale)).error, /changed/);
		const ownerCalendar = other.hold(Calendar.contract, { workspace, thing }, ctx);
		await until(ownerCalendar.state, () => !!ownerCalendar.finishSignIn, within("owner access", ctx));
		const attempt = await start();
		const { source } = await calendar.list!(query, ctx);
		assert.ok(
			(await ownerCalendar.finishSignIn!({ ...range, source, attempt }, ctx)).error,
			"Only the person who signed in can adopt",
		);
		assert.equal((await finish(attempt)).error, "");
		assert.ok((await finish(attempt)).error);
		const view = await calendar.list!(query, ctx);
		assert.equal(view.provider, provider);
		assert.equal(view.setup, "");
		assert.equal(view.email, email);
		assert.doesNotMatch(JSON.stringify(view), privateData);
		subject = randomUUID();
		assert.match((await finish(await start())).error, /different account/);
		assert.equal(view.events[0]?.fields.title, "Lunch");
		assert.ok(
			(await calendar.refresh!({ ...range, source }, ctx)).error,
			"A stale source cannot refresh the new account",
		);
		assert.equal(renewals.length, 0);
		const refresh = () => calendar.refresh!({ ...range, source: view.source }, ctx);
		assert.equal((await refresh()).error, "");
		assert.equal((await refresh()).error, "");
		const refused = await refresh();
		assert.match(refused.error, provider === "google" ? /sign-in/ : /Reconnect this calendar/);
		assert.doesNotMatch(refused.error, privateData);
		// Even the site owner must not renew Sam's token once Sam loses access.
		await role("viewer");
		assert.match((await ownerCalendar.refresh!({ ...range, source: view.source }, ctx)).error, /permission/);
		assert.deepEqual(renewals, ["fixture-refresh", "fixture-rotated", "fixture-rotated"]);
		const db = await readFile(join(server.dataDir, "server", "catherder.calendar", thing, "calendar.sqlite"), "utf8");
		assert.doesNotMatch(db, privateData);
		assert.equal((await ownerCalendar.list!(query, ctx)).events[0]?.fields.title, "Lunch");
		assert.equal((await ownerCalendar.disconnect!({ source: view.source }, ctx)).error, "");
		const empty = await ownerCalendar.list!(query, ctx);
		assert.equal(empty.total, 0);
		assert.equal(empty.provider, "local");
		assert.equal(empty.setup, "");
		assert.notEqual(empty.source, source);
	}
	assert.doesNotMatch(JSON.stringify(server.errors), privateData);
});
