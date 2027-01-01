import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { it, type TestContext } from "node:test";
import { setTimeout as pause } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as ctx, type Reference, type ThingId, until, Workspace } from "@earendil-works/pi-roam/v1";
import { CredentialSignIn } from "@earendil-works/pi-roam/v1/auth";
import { FileVaultKind } from "@earendil-works/pi-roam/v1/secrets";
import { OneThing } from "@earendil-works/pi-roam/v1/server";
import { Secrets, withSecret } from "@earendil-works/pi-roam/v1/server/secrets";
import {
	ids,
	owner,
	person,
	type TestServer,
	testServer,
	thingsStore,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import { Registration } from "catherder-google-auth/contract";
import { Mailbox } from "../contract.ts";
import { stage } from "./plugins.ts";

const account = { host: "imap.gmail.com", port: 993, user: "ann@gmail.com", minutes: 0 };
const password = "abcd efgh ijkl mnop";
const secrets = /fixture-|abcd ?efgh|eyJhbGci/;
const id = "local@example.org";
type Held = Reference<typeof Mailbox.contract>;

// A real Pi including the vault, permissions, scheduler and Notmuch. Keep the agent's reference open
// through connection and removal of its Read permission.
async function mailbox(t: TestContext, google: boolean) {
	const old = process.env.ROAM_MAIL_MBSYNC;
	let active: TestServer | undefined;
	t.after(async () => {
		try {
			await active?.close(ctx);
		} finally {
			if (old === undefined) delete process.env.ROAM_MAIL_MBSYNC;
			else process.env.ROAM_MAIL_MBSYNC = old;
		}
	});
	const { mail, auth } = await stage(t);
	process.env.ROAM_MAIL_MBSYNC = fileURLToPath(new URL("./fixture-gmail.sh", import.meta.url));
	const server = await testServer({ plugins: google ? [mail, auth] : [mail] }, ctx);
	active = server;
	const restart = async () => {
		active = await server.restart(ctx);
		return active;
	};
	const store = await thingsStore(server.host, ctx);
	const workspace = store.pi;
	const admin = await owner(server, ctx);
	const by = { kind: "person", person: admin.person } as const;
	const client = await server.client(admin, ctx);
	const place = client.hold(Workspace, { workspace }, ctx);
	await until(place.state, () => !!place.makeThing, within("make", ctx));
	await server.host.root(async (c) => {
		await until((await c.get(OneThing, { kind: FileVaultKind.name })).thing, Boolean, within("vault", c));
	}, ctx);
	const make = async (kind: typeof Mailbox.name | typeof Registration.name, name: string) =>
		(await place.makeThing!({ kind, name, input: {} }, ctx)).thing;
	const thing = await make(Mailbox.name, "Mail");
	const ref = client.hold(Mailbox.contract, { workspace, thing }, ctx);
	await until(ref.state, () => !!ref.configure, within("mailbox", ctx));
	const session = ids.session("reader");
	await store.setRole(
		{
			workspace,
			party: { kind: "agent", session },
			role: google ? "editor" : "viewer",
			source: { kind: "manual" },
			by,
		},
		ctx,
	);
	const worker = await server.client({ kind: "worker", session }, ctx);
	const agent = worker.hold(Mailbox.contract, { workspace, thing }, ctx);
	const ready = await until(
		agent.state,
		({ kind }) => kind === "live" || kind === "failed",
		within("agent has Read", ctx),
	);
	assert.equal(ready.kind, "live", JSON.stringify(ready));
	assert.ok(agent.run);
	assert.equal(agent.refresh, undefined);
	assert.equal(agent.configure, undefined);
	assert.equal(agent.startSignIn, undefined);
	assert.equal(agent.finishSignIn, undefined);
	assert.equal(agent.setOrganizing, undefined);
	assert.equal(agent.googleRegistrations, undefined);
	const file = (name: string) =>
		readFile(join(server.dataDir, "server", "catherder.imap-mailboxes", thing, name), "utf8");
	return { server, restart, store, workspace, by, client, make, thing, ref, agent, session, file };
}

async function idle(ref: Held) {
	for (;;) {
		const status = await ref.status!({}, ctx);
		assert.doesNotMatch(JSON.stringify(status), secrets);
		if (!status.phase) return status;
		await pause(25);
	}
}

async function refresh(ref: Held) {
	assert.equal((await ref.refresh!({}, ctx)).error, "");
	return idle(ref);
}

async function readOnly(
	{ ref, agent, file, store, workspace, by, session, thing }: Awaited<ReturnType<typeof mailbox>>,
	method: string,
) {
	const status = await idle(ref);
	assert.equal(status.error, "");
	assert.ok(status.available);
	assert.equal(status.gmail, method);
	assert.equal(status.email, account.user);
	assert.equal(status.organizing, false);
	const { host, port, user, minutes } = status;
	assert.deepEqual({ host, port, user, minutes }, account);
	assert.equal((await ref.run!({ command: "count", args: ["tag:unread"] }, ctx)).output.trim(), "1");
	const messages = [id];
	const blocked = /Organizing is off/i;
	assert.match((await ref.mark_read!({ messages }, ctx)).error, blocked);
	assert.match((await ref.create_folder!({ folder: "Label" }, ctx)).error, blocked);
	assert.match((await ref.move!({ messages, from: "Inbox", to: "Label" }, ctx)).error, blocked);
	assert.match((await ref.trash!({ messages, from: "Inbox" }, ctx)).error, blocked);
	assert.match((await ref.move_folder!({ from: "Label", parent: "Inbox" }, ctx)).error, blocked);
	assert.equal((await ref.openMail!({ id, thread: false }, ctx)).letters[0].unread, true);
	// Both credential types expose the ordinary local Mailbox reads. Neither requires registration Use
	// from the reader, hands out credentials, starts an IMAP connection or bypasses the mailbox switch.
	const before = await file("calls");
	assert.deepEqual(await agent.status!({}, ctx), status);
	assert.deepEqual(await agent.folders!({}, ctx), await ref.folders!({}, ctx));
	const query = { folder: "Inbox", query: "", threads: false, offset: 0 };
	assert.deepEqual(await agent.list!(query, ctx), await ref.list!(query, ctx));
	assert.deepEqual(await agent.openMail!({ id, thread: false }, ctx), await ref.openMail!({ id, thread: false }, ctx));
	assert.deepEqual(await agent.replyReferences!({ id }, ctx), await ref.replyReferences!({ id }, ctx));
	assert.deepEqual(await agent.download!({ id, part: 1 }, ctx), await ref.download!({ id, part: 1 }, ctx));
	for (const [command, args, match] of [
		["search", ["--output=messages", "subject:Gmail"], /local@example.org/],
		["show", ["--format=json", `id:${id}`], /Hello/],
		["address", ["--output=sender", "*"], /t@example.org/],
		["count", ["tag:unread"], /^1/],
		["help", [], /Notmuch/],
	] as const) {
		const response = await agent.run!({ command, args: [...args] }, ctx);
		assert.equal(response.error, "");
		assert.match(response.output, match);
		assert.doesNotMatch(response.output, secrets);
	}
	// The same viewer and editor permissions apply after an admin opts in.
	if (method === "password") assert.equal(agent.mark_read, undefined);
	else assert.match((await agent.mark_read!({ messages }, ctx)).error, blocked);
	assert.equal(await file("calls"), before);
	assert.equal((await ref.setOrganizing!({ enabled: true, trashFolder: "" }, ctx)).error, "");
	assert.equal((await agent.status!({}, ctx)).organizing, true);
	if (method === "password") assert.equal(agent.create_folder, undefined);
	else {
		assert.equal((await agent.create_folder!({ folder: "Projects/2026" }, ctx)).changed, 1);
		assert.equal((await agent.mark_read!({ messages }, ctx)).changed, 1);
		assert.equal((await ref.status!({}, ctx)).changes.length, 2);
		assert.match((await ref.setOrganizing!({ enabled: false, trashFolder: "" }, ctx)).error, /pending/);
		assert.match((await agent.move!({ messages, from: "Inbox", to: "Projects/2026" }, ctx)).error, /Refresh/);
	}
	if (method === "password")
		assert.equal((await ref.setOrganizing!({ enabled: false, trashFolder: "" }, ctx)).error, "");
	await store.setRole(
		{ workspace, thing, party: { kind: "agent", session }, role: "none", source: { kind: "manual" }, by },
		ctx,
	);
	await until(agent.state, (s) => s.kind === "failed", within("agent lost Read", ctx));
	assert.equal(
		(await ref.run!({ command: "count", args: ["tag:unread"] }, ctx)).output.trim(),
		method === "password" ? "1" : "0",
	);
	for (const name of ["account.json", "history.json", ".mbsyncrc"]) assert.doesNotMatch(await file(name), secrets);
	return status;
}

it("normalizes and vaults a Gmail app password without a registration provider; agents need Read", async (t) => {
	const pi = await mailbox(t, false);
	const { ref, file, server, thing } = pi;
	const { available, choices } = await ref.googleRegistrations!({}, ctx);
	assert.deepEqual([available, choices], [false, []]);
	assert.match((await ref.configure!({ ...account, password: "not-an-app-password" }, ctx)).error, /app password/i);
	assert.equal((await ref.configure!({ ...account, host: "IMAP.GOOGLEMAIL.COM.", password }, ctx)).error, "");
	await readOnly(pi, "password");
	const { token } = JSON.parse(await file("account.json"));
	await server.host.root(async (c) => {
		await withSecret(
			await c.get(Secrets, {}),
			{ thing, token },
			(bytes) => {
				assert.equal(new TextDecoder().decode(bytes), "abcdefghijklmnop");
			},
			c,
		);
	}, ctx);
	// With organizing off, stale journal entries must not run.
	await writeFile(
		join(server.dataDir, "server", "catherder.imap-mailboxes", thing, "folder-operation.json"),
		JSON.stringify({ from: "Inbox", to: "Other" }),
	);
	assert.equal((await refresh(ref)).error, "");
	assert.equal(await file("calls"), "login password\npull password\npull password\n");
	await writeFile(join(server.dataDir, "server", "catherder.imap-mailboxes", thing, "simulate-bandwidth-limit"), "");
	const manual = await refresh(ref);
	assert.match(manual.error, /Gmail.*limited downloads.*Refresh later/);
	assert.ok(manual.available);
	assert.equal((await ref.configure!({ ...account, minutes: 5, password: "" }, ctx)).error, "");
	const start = Date.now();
	const automatic = await refresh(ref);
	assert.match(automatic.error, /Gmail.*limited downloads.*Automatic sync.*15 minutes/);
	const history = JSON.parse(await file("history.json"));
	assert.ok(history.retryAfter >= start + 15 * 60000);
	assert.ok(!history.reconnect);
	assert.doesNotMatch(JSON.stringify(history), secrets);
});

const clientId = "people.apps.googleusercontent.com";

function fakeGoogle(t: TestContext, callback: string) {
	// No outbound requests. The one real fetch below is Pi's own loopback callback.
	const real = globalThis.fetch;
	const unexpected: string[] = [];
	t.after(() => {
		globalThis.fetch = real;
		assert.deepEqual(unexpected, [], "no revoke or other network request");
	});
	const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
	const header = { alg: "RS256", kid: "test" };
	const encode = (data: unknown) => Buffer.from(JSON.stringify(data)).toString("base64url");
	let page = new URLSearchParams();
	let grant = "";
	let secret = "";
	const renewals: string[] = [];
	globalThis.fetch = async (input, init) => {
		const url = new URL(input instanceof Request ? input.url : input);
		if (url.href === "https://www.googleapis.com/oauth2/v3/certs")
			return Response.json({ keys: [{ ...publicKey.export({ format: "jwk" }), ...header, use: "sig" }] });
		if (url.href !== "https://oauth2.googleapis.com/token") {
			unexpected.push(url.origin + url.pathname);
			throw new Error("Unexpected network request");
		}
		assert.equal(init?.redirect, "error");
		const form = init?.body as URLSearchParams;
		assert.equal(form.get("client_id"), clientId);
		assert.equal(form.get("client_secret"), secret);
		const token = { expires_in: 3600, token_type: "Bearer" };
		if (form.get("grant_type") === "refresh_token") {
			renewals.push(form.get("refresh_token")!);
			if (renewals.length === 1)
				return Response.json({ ...token, access_token: "fixture-access-new", refresh_token: "fixture-rotated" });
			if (renewals.length === 2) return Response.json({ ...token, access_token: "fixture-access-next" });
			return Response.json({ error: "invalid_grant", error_description: "fixture-private" }, { status: 400 });
		}
		assert.equal(form.get("grant_type"), "authorization_code");
		assert.equal(form.get("redirect_uri"), callback);
		assert.equal(form.get("code"), `fixture-code-${grant}`);
		assert.equal(
			createHash("sha256").update(form.get("code_verifier")!).digest("base64url"),
			page.get("code_challenge"),
		);
		const claims = {
			iss: "https://accounts.google.com",
			aud: clientId,
			sub: grant === "wrong" ? "100000000000000000002" : "100000000000000000001",
			email: account.user,
			email_verified: grant !== "unverified",
			nonce: page.get("nonce"),
			exp: Date.now() / 1000 + 300,
		};
		const jwt = `${encode(header)}.${encode(claims)}`;
		return Response.json({
			...token,
			access_token: `fixture-access-${grant}`,
			refresh_token: `fixture-refresh-${grant}`,
			scope: "openid https://www.googleapis.com/auth/userinfo.email https://mail.google.com/",
			id_token: `${jwt}.${sign("RSA-SHA256", Buffer.from(jwt), privateKey).toString("base64url")}`,
		});
	};
	async function agree(address: string, name: string) {
		grant = name;
		const url = new URL(address);
		assert.equal(url.origin + url.pathname, "https://accounts.google.com/o/oauth2/v2/auth");
		assert.notEqual(page.get("state"), url.searchParams.get("state"));
		assert.notEqual(page.get("nonce"), url.searchParams.get("nonce"));
		page = url.searchParams;
		assert.equal(page.get("scope"), "openid email https://mail.google.com/");
		assert.equal(page.get("include_granted_scopes"), null);
		assert.equal(page.get("client_id"), clientId);
		assert.equal(page.get("redirect_uri"), callback);
		assert.equal(page.get("code_challenge_method"), "S256");
		assert.equal(page.get("prompt"), "consent");
		assert.equal(page.get("access_type"), "offline");
		assert.equal(page.get("login_hint"), name === "first" ? null : account.user);
		assert.ok(page.get("state") && page.get("nonce"));
		assert.doesNotMatch(address, /fixture-|client_secret|code_verifier/);
		const back = new URL(callback);
		back.search = new URLSearchParams({ state: page.get("state")!, code: `fixture-code-${name}` }).toString();
		assert.equal((await real(back, { redirect: "error" })).status, 200);
	}
	return {
		agree,
		renewals,
		setSecret: (value: string) => {
			secret = value;
		},
	};
}

it("binds Gmail consent to a person, mailbox, Google subject and current registration; renews only a checked grant", async (t) => {
	const pi = await mailbox(t, true);
	const { server, workspace, store, by, client, make, thing, ref, file } = pi;
	const callback = `http://127.0.0.1:${server.port}/x/pi.auth/callback`;
	const google = fakeGoogle(t, callback);
	const marked = await make(Registration.name, "Agents");
	const registration = await make(Registration.name, "People");
	const save = async (id: ThingId, value: string) => {
		const app = client.hold(Registration.contract, { workspace, thing: id }, ctx);
		await until(app.state, () => !!app.setClient, within("registration", ctx));
		const web = {
			client_id: id === marked ? "agent.apps.googleusercontent.com" : clientId,
			client_secret: value,
			redirect_uris: [callback],
		};
		const bytes = new TextEncoder().encode(JSON.stringify({ web }));
		assert.equal((await app.setClient!({ file: bytes, agentMarked: id === marked }, ctx)).error, "");
		if (id === registration) google.setSecret(value);
	};
	await save(marked, "fixture-agents");
	await save(registration, "fixture-client");

	// The owner refreshes the account, but it is Ann's continued permission that matters.
	const ann = await person(server, { name: "Ann", in: [workspace], role: "viewer" }, ctx);
	const role = (thing: ThingId, role: "admin" | "none" | "viewer") =>
		store.setRole(
			{ workspace, thing, party: { kind: "person", person: ann.person }, role, source: { kind: "manual" }, by },
			ctx,
		);
	await role(thing, "admin");
	const personClient = await server.client(ann, ctx);
	const hers = personClient.hold(Mailbox.contract, { workspace, thing }, ctx);
	await until(hers.state, () => !!hers.startSignIn, within("Ann has Manage", ctx));
	assert.deepEqual(await hers.googleRegistrations!({}, ctx), {
		available: true,
		choices: [{ id: registration, name: "People", clientId, web: true }],
		error: "",
	});
	const args = { method: "google", registration, minutes: 0, user: "" };
	await assert.rejects(hers.startSignIn!({ ...args, registration: marked }, ctx));

	const signIn = personClient.hold(CredentialSignIn, {}, ctx);
	async function consent(name: string) {
		const attempt = await hers.startSignIn!(args, ctx);
		const asking = await until(
			signIn.attempt,
			(a) => a?.attempt === attempt && (a.status !== "working" || a.notices.some((n) => n.type === "auth_url")),
			within("Google consent", ctx),
		);
		assert.ok(asking?.status === "working", JSON.stringify(asking));
		assert.equal(asking.target, "google");
		const notice = asking.notices.find((n) => n.type === "auth_url");
		assert.ok(notice?.type === "auth_url");
		await google.agree(notice.url, name);
		const ended = await until(
			signIn.attempt,
			(a) => a?.attempt === attempt && a.status !== "working",
			within("signed in", ctx),
		);
		assert.doesNotMatch(JSON.stringify(ended), secrets);
		assert.equal(ended?.status, name === "unverified" ? "ended" : "done", JSON.stringify(ended));
		return { attempt };
	}
	const second = await make(Mailbox.name, "Second");
	await role(second, "admin");
	const other = personClient.hold(Mailbox.contract, { workspace, thing: second }, ctx);
	await until(other.state, () => !!other.finishSignIn, within("second mailbox", ctx));
	const first = await consent("first");
	assert.ok((await ref.finishSignIn!(first, ctx)).error, "not the person who signed in");
	assert.ok((await other.finishSignIn!(first, ctx)).error, "not the selected mailbox");
	assert.equal((await hers.finishSignIn!(first, ctx)).error, "");
	assert.equal((await readOnly(pi, "oauth")).registration, registration);
	assert.ok((await hers.finishSignIn!(first, ctx)).error, "single use");
	assert.ok((await ref.configure!({ ...account, password }, ctx)).error, "no password fallback");
	await assert.rejects(hers.startSignIn!({ method: "oauth", user: account.user, minutes: 0 }, ctx), /new Mailbox/i);
	assert.equal(await file("calls"), "login first\npull first\n");
	const saved = await file("account.json");

	// Even the owner cannot use a still-valid cached token after Ann loses Use.
	const beforeLoss = await consent("before-loss");
	await role(registration, "none");
	assert.deepEqual((await hers.googleRegistrations!({}, ctx)).choices, []);
	assert.match((await hers.finishSignIn!(beforeLoss, ctx)).error, /registration|permission/i);
	assert.match((await refresh(ref)).error, /registration|permission/i);
	assert.equal(await file("calls"), "login first\npull first\n");
	assert.deepEqual(google.renewals, []);
	assert.equal((await ref.status!({}, ctx)).changes.length, 2);
	await role(registration, "viewer");

	// An unverified email cannot finish consent. A new subject with the same verified email cannot replace the account.
	await consent("unverified");
	assert.match((await hers.finishSignIn!(await consent("wrong"), ctx)).error, /different account/i);
	const rejected = await hers.finishSignIn!(await consent("denied"), ctx);
	assert.match(rejected.error, /Google sign-in succeeded.*IMAP.*try again.*Workspace administrator/);
	assert.doesNotMatch(rejected.error, /reconnect|Settings/);
	assert.doesNotMatch(rejected.error, secrets);
	const stale = await consent("stale");
	await save(registration, "fixture-changed");
	assert.match((await hers.finishSignIn!(stale, ctx)).error, /changed/i);
	assert.equal(await file("account.json"), saved);
	const checked = "login first\npull first\nlogin denied\n";
	assert.equal(await file("calls"), checked);

	// Same-client edits invalidate cached access, not the grant. Google rotates the refresh token only once.
	assert.equal((await refresh(ref)).error, "");
	assert.deepEqual((await ref.status!({}, ctx)).changes, []);
	assert.match(await file(".mbsyncrc"), /^Sync Pull PushFlags\nCreate Both$/m);
	assert.equal((await ref.setOrganizing!({ enabled: false, trashFolder: "" }, ctx)).error, "");
	await save(registration, "fixture-changed-again");
	assert.equal((await refresh(ref)).error, "");
	assert.equal(await file("calls"), `${checked}pull new\npull next\n`);
	const restarted = await pi.restart();
	const nextClient = await restarted.client(await owner(restarted, ctx), ctx);
	const again = nextClient.hold(Mailbox.contract, { workspace, thing }, ctx);
	await until(again.state, () => !!again.refresh, within("mailbox after restart", ctx));
	const expired = await refresh(again);
	assert.match(expired.error, /reconnect|connect.*again/i);
	assert.ok(expired.available);
	assert.equal(JSON.parse(await file("history.json")).reconnect, true);
	assert.deepEqual(google.renewals, ["fixture-refresh-first", "fixture-rotated", "fixture-rotated"]);
	assert.equal((await again.run!({ command: "count", args: ["*"] }, ctx)).output.trim(), "2");
	assert.equal(await file("calls"), `${checked}pull new\npull next\n`);
	assert.doesNotMatch(
		JSON.stringify([server.errors, restarted.errors, await file("history.json"), await file("account.json")]),
		secrets,
	);
	const place = nextClient.hold(Workspace, { workspace }, ctx);
	await until(place.state, () => !!place.removeThing, within("remove mailbox", ctx));
	await place.removeThing!({ thing }, ctx);
	// Removing commits first; Pi runs the kind’s deleted hook asynchronously.
	for (let i = 0; i < 200 && (await file("account.json").catch(() => false)); i++) await pause(25);
	await assert.rejects(file("account.json"), { code: "ENOENT" });
	const stillHere = nextClient.hold(Registration.contract, { workspace, thing: registration }, ctx);
	await until(stillHere.state, (state) => state.kind === "live", within("registration unaffected", ctx));
	assert.equal(stillHere.clientId?.value, clientId);
});
