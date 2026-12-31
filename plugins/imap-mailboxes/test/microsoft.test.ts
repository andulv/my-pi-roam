import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, randomUUID, sign } from "node:crypto";
import { cp, mkdtemp, readFile, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import { setTimeout as pause } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as ctx, until, Workspace } from "@earendil-works/pi-roam/v1";
import { CredentialSignIn } from "@earendil-works/pi-roam/v1/auth";
import { FileVaultKind } from "@earendil-works/pi-roam/v1/secrets";
import { OneThing } from "@earendil-works/pi-roam/v1/server";
import { owner, testServer, thingsStore, within } from "@earendil-works/pi-roam/v1/testing";
import { Mailbox, MicrosoftApp } from "../contract.ts";
import { renew } from "../microsoft.ts";

it("explains Microsoft app failures without returning provider text or request data", async (t) => {
	const real = globalThis.fetch;
	t.after(() => {
		globalThis.fetch = real;
	});
	const cases: [Record<string, unknown>, RegExp][] = [
		[{ error_codes: [7000215] }, /AADSTS7000215.*Value/],
		[{ error_description: "AADSTS7000222: private-details" }, /expired.*AADSTS7000222/],
		[{ error_codes: [700025] }, /public client.*Web/],
		[{ error_codes: [50011] }, /redirect URI/],
		[{ error_codes: [65004] }, /declined/],
		[{ error_codes: [53003] }, /policy blocked/],
		[{ error_codes: [65001] }, /consent/],
		[{ error: "unauthorized_client" }, /unauthorized_client/],
		[{ error_codes: [987654321] }, /invalid_client/],
	];
	for (const [details, expected] of cases) {
		globalThis.fetch = async () =>
			Response.json({ error: "invalid_client", error_description: "private-details", ...details }, { status: 401 });
		await assert.rejects(
			renew({ id: randomUUID(), secret: "private-secret" }, "private-token", new AbortController().signal),
			(e: Error) => {
				assert.match(e.message, expected);
				assert.doesNotMatch(e.message, /private-|987654321/);
				return true;
			},
		);
	}
});

// Actual Pi, vault, callback, scheduler and index. Stand in only for Microsoft and the IMAP executable.
it("binds Microsoft consent to a mailbox, verifies identity and PKCE, rotates grants and keeps mail after revocation", async (t) => {
	const dir = await mkdtemp(join(tmpdir(), "mail-oauth-"));

	const src = fileURLToPath(new URL("..", import.meta.url));
	const plugin = join(dir, "mail");
	await cp(src, plugin, { recursive: true, filter: (path) => !path.slice(src.length).startsWith("node_modules") });
	await symlink(join(src, "node_modules"), join(plugin, "node_modules"), "dir");
	const real = globalThis.fetch,
		mbsync = process.env.ROAM_MAIL_MBSYNC;
	t.after(() => {
		globalThis.fetch = real;
		if (mbsync) process.env.ROAM_MAIL_MBSYNC = mbsync;
		else delete process.env.ROAM_MAIL_MBSYNC;
	});
	process.env.ROAM_MAIL_MBSYNC = join(src, "test", "fixture-mbsync.sh");
	const id = randomUUID(),
		tid = randomUUID(),
		user = "alice@example.invalid";
	let oid = randomUUID(),
		badNonce = false;
	const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
	const encode = (data: unknown) => Buffer.from(JSON.stringify(data)).toString("base64url");
	let page = new URLSearchParams();
	const grants: string[] = [];
	const origin = "https://login.microsoftonline.com";
	globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
		const url = new URL(input instanceof Request ? input.url : input);
		if (url.origin !== origin) return real(input, init);
		assert.equal(init?.redirect, "error");
		if (url.pathname.endsWith("/keys"))
			return Response.json({
				keys: [
					{
						...publicKey.export({ format: "jwk" }),
						kid: "sample",
						use: "sig",
						issuer: `${origin}/{tenantid}/v2.0`,
					},
				],
			});
		assert.equal(url.pathname, "/common/oauth2/v2.0/token");
		const body = init?.body as URLSearchParams;
		assert.equal(body.get("client_id"), id);
		if (body.get("scope") === "openid") {
			assert.equal(page.get("scope"), "openid");
			if (body.get("client_secret") === "fixture-wrong")
				return Response.json(
					{ error: "invalid_client", error_codes: [7000215], error_description: "fixture-wrong" },
					{ status: 401 },
				);
			assert.match(body.get("client_secret") ?? "", /^fixture-(previous|secret)$/);
		} else assert.equal(body.get("client_secret"), "fixture-secret");
		const result = {
			access_token: "fixture-access",
			expires_in: 60,
			token_type: "Bearer",
			scope: "https://outlook.office.com/IMAP.AccessAsUser.All",
		};
		if (body.get("grant_type") === "refresh_token") {
			grants.push(body.get("refresh_token")!);
			if (grants.length === 1) return Response.json({ ...result, refresh_token: "fixture-rotated" });
			if (grants.length === 2) return Response.json(result);
			return Response.json(
				{ error: "invalid_grant", error_description: "fixture-secret fixture-access" },
				{ status: 400 },
			);
		}
		assert.equal(body.get("code"), "test-code");
		assert.equal(body.get("redirect_uri"), page.get("redirect_uri"));
		assert.equal(
			createHash("sha256").update(body.get("code_verifier")!).digest("base64url"),
			page.get("code_challenge"),
		);
		const jwt = `${encode({ alg: "RS256", kid: "sample" })}.${encode({ iss: `${origin}/${tid}/v2.0`, aud: id, tid, oid, sub: "subject", preferred_username: user, exp: Date.now() / 1000 + 300, nonce: badNonce ? "wrong" : page.get("nonce") })}`;
		return Response.json({
			...result,
			id_token: `${jwt}.${sign("RSA-SHA256", Buffer.from(jwt), privateKey).toString("base64url")}`,
			refresh_token: "fixture-refresh",
		});
	}) as typeof fetch;
	const server = await testServer({ plugins: [plugin] }, ctx);
	t.after(async () => {
		await server.close(ctx);
		await rm(dir, { recursive: true, force: true });
	});
	const workspace = (await thingsStore(server.host, ctx)).pi;
	const client = await server.client(await owner(server, ctx), ctx);
	const place = client.hold(Workspace, { workspace }, ctx);
	await until(place.state, () => !!place.makeThing, within("make", ctx));
	const app = await server.host.root(async (c) => {
		await until((await c.get(OneThing, { kind: FileVaultKind.name })).thing, Boolean, within("vault", c));
		return until((await c.get(OneThing, { kind: MicrosoftApp.name })).thing, Boolean, within("app", c));
	}, ctx);
	const registration = client.hold(MicrosoftApp.contract, { workspace, thing: app }, ctx);
	await until(registration.state, () => !!registration.setClient, within("registration", ctx));
	const make = async () => {
		const { thing } = await place.makeThing!({ kind: Mailbox.name, name: "Outlook", input: {} }, ctx);
		const ref = client.hold(Mailbox.contract, { workspace, thing }, ctx);
		await until(ref.state, () => !!ref.startSignIn, within("mailbox", ctx));
		return { thing, ref };
	};
	const { thing, ref } = await make(),
		other = await make();
	const auth = client.hold(CredentialSignIn, {}, ctx);
	const start = async (check = false) => {
		const attempt = check
			? await registration.startCheck!({ id }, ctx)
			: await ref.startSignIn!({ method: "oauth", user, minutes: 0 }, ctx);
		const asking = await until(
			auth.attempt,
			(a) => a?.attempt === attempt && (a.status === "ended" || (a.status === "working" && !!a.notices.length)),
			within("authorize", ctx),
		);
		assert.ok(asking?.status === "working", JSON.stringify(asking));
		const notice = asking.notices.find((n) => n.type === "auth_url");
		assert.ok(notice?.type === "auth_url");
		const url = new URL(notice.url);
		page = url.searchParams;
		assert.equal(url.origin + url.pathname, `${origin}/common/oauth2/v2.0/authorize`);
		assert.equal(
			page.get("scope"),
			check ? "openid" : "openid profile email offline_access https://outlook.office.com/IMAP.AccessAsUser.All",
		);
		assert.equal(page.get("code_challenge_method"), "S256");
		assert.ok(page.get("nonce"));
		assert.ok(page.get("state"));
		assert.doesNotMatch(notice.url, /fixture-|client_secret|code_verifier/);
		const back = new URL(page.get("redirect_uri")!);
		assert.equal(back.pathname, "/x/pi.auth/callback");
		back.search = new URLSearchParams({ state: page.get("state")!, code: "test-code" }).toString();
		assert.equal((await fetch(back)).status, 200);
		const ended = await until(
			auth.attempt,
			(a) => a?.status === "done" || a?.status === "ended",
			within("consent", ctx),
		);
		assert.equal(ended?.status, badNonce ? "ended" : "done", JSON.stringify(ended));
		assert.doesNotMatch(JSON.stringify(ended), /fixture-|test-code/);
		return { attempt };
	};
	const save = async (value: string, proof: Awaited<ReturnType<typeof start>>) =>
		registration.setClient!({ ...proof, id, secret: new TextEncoder().encode(value) }, ctx);
	for (const value of ["previous", "secret"]) {
		const proof = await start(true);
		assert.equal((await save(`fixture-${value}`, proof)).error, "");
		assert.match((await save("fixture-wrong", proof)).error, /expired/);
	}
	const refused = await save("fixture-wrong", await start(true));
	assert.match(refused.error, /AADSTS7000215/);
	assert.doesNotMatch(refused.error, /fixture/);
	const proof = await start(true);
	for (const bad of [randomUUID(), "abc••••••"]) assert.match((await save(bad, proof)).error, /Value/);
	const wait = async () => {
		for (let n = 0; n < 200; n++) {
			const status = await ref.status!({}, ctx);
			if (!status.phase) return status;
			await pause(30);
		}
		throw new Error("sync did not finish");
	};
	const attempt = await start();
	assert.ok((await save("fixture-wrong", attempt)).error);
	assert.ok((await other.ref.finishSignIn!(attempt, ctx)).error);
	assert.equal((await ref.finishSignIn!(attempt, ctx)).error, "");
	const first = await wait();
	assert.equal(first.error, "");
	assert.ok(first.available && first.microsoft);
	assert.ok((await ref.finishSignIn!(attempt, ctx)).error);
	assert.ok((await ref.configure!({ host: first.host, port: 993, user, minutes: 0, password: "no" }, ctx)).error);
	await ref.refresh!({}, ctx);
	assert.equal((await wait()).error, "");
	await ref.refresh!({}, ctx);
	const expired = await wait();
	assert.match(expired.error, /Reconnect/);
	assert.ok(expired.available);
	assert.deepEqual(grants, ["fixture-refresh", "fixture-rotated", "fixture-rotated"]);
	assert.equal((await ref.run!({ command: "count", args: ["*"] }, ctx)).output.trim(), "1");
	for (const file of ["account.json", "history.json", ".mbsyncrc"])
		assert.doesNotMatch(
			await readFile(join(server.dataDir, "server", "catherder.imap-mailboxes", thing, file), "utf8"),
			/fixture-|test-code/,
		);
	const original = oid;
	oid = randomUUID();
	assert.match((await ref.finishSignIn!(await start(), ctx)).error, /different account/);
	oid = original;
	grants.length = 0;
	assert.equal((await ref.finishSignIn!(await start(), ctx)).error, "");
	assert.equal((await wait()).error, "");
	assert.equal(
		(
			await ref.configure!(
				{ host: first.host, port: 993, user, email: "alias@example.org", minutes: 0, password: "" },
				ctx,
			)
		).error,
		"",
	);
	const updated = await wait();
	assert.equal(updated.email, "alias@example.org");
	assert.ok(updated.microsoft);
	badNonce = true;
	await start();
	assert.doesNotMatch(JSON.stringify([expired, server.errors]), /fixture-|test-code/);
});
