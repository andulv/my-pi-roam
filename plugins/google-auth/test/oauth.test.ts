import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { it, type TestContext } from "node:test";
import type { CredentialInteraction } from "@earendil-works/pi-roam/v1/server/auth";
import { GoogleProblem, type Hops, type Round, readClient, renew, signIn } from "../oauth.ts";

const origin = "https://pi.example.invalid";
const callback = `${origin}/x/pi.auth/callback`;
const next = "/x/catherder.google-auth/next";
const web = { id: "sample.apps.googleusercontent.com", secret: "private-secret", web: true, redirects: [callback] };
const desktop = { ...web, web: false, redirects: [] };
const drive = "https://www.googleapis.com/auth/drive";
const sheets = "https://www.googleapis.com/auth/spreadsheets";
const scopes = ["openid", "email", drive];
const mailScope = "https://www.googleapis.com/auth/userinfo.email";
const round: Round = { client: web, scopes, enough: (given) => given.includes(drive) };
const pair = [
	{ ...round, client: { ...web, id: "first.apps.googleusercontent.com", redirects: [origin + next] } },
	round,
];
const access = { access_token: "private-access", expires_in: 3600, token_type: "Bearer" };
const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const key = { ...publicKey.export({ format: "jwk" }), kid: "sample", use: "sig", alg: "RS256" };
const encode = (data: unknown) => Buffer.from(JSON.stringify(data)).toString("base64url");
const problem = (code: GoogleProblem["code"]) => (error: unknown) => {
	assert.ok(error instanceof GoogleProblem);
	assert.equal(error.code, code, error.message);
	assert.doesNotMatch(error.message, /private-|example\.invalid/);
	return true;
};

it("doesn't guess the client type or expose malformed credentials", () => {
	const fields = { client_id: web.id, client_secret: web.secret };
	assert.deepEqual(readClient(JSON.stringify({ installed: fields })), desktop);
	assert.deepEqual(readClient(JSON.stringify({ web: { ...fields, redirect_uris: [callback] } })), web);
	assert.throws(() => readClient(JSON.stringify({ installed: fields, web: fields })), problem("client"));
	assert.throws(() => readClient("private-broken"), problem("client"));
});

// Return a signed identity for the actual client and nonce on the consent page.
function google(t: TestContext) {
	const forms: URLSearchParams[] = [];
	const g = {
		forms,
		claims: {} as Record<string, unknown>,
		body: {} as Record<string, unknown>,
		badSignature: false,
		page: new URLSearchParams(),
		async connect(current = round, change?: (back: URL) => void) {
			const b = browser();
			const done = b.start([current]);
			const back = g.agree(await b.shown);
			change?.(back);
			b.caught(back.href);
			return done;
		},
		agree(url: URL) {
			g.page = url.searchParams;
			const back = new URL(g.page.get("redirect_uri")!);
			back.searchParams.set("state", g.page.get("state")!);
			back.searchParams.set("code", "private-code");
			return back;
		},
	};
	t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
		if (url === "https://www.googleapis.com/oauth2/v3/certs") return Response.json({ keys: [key] });
		assert.equal(url, "https://oauth2.googleapis.com/token");
		assert.equal(init.redirect, "error");
		forms.push(init.body as URLSearchParams);
		const claims = {
			iss: "https://accounts.google.com",
			aud: g.page.get("client_id"),
			sub: "stable-id",
			exp: Date.now() / 1000 + 300,
			email: "verified@example.invalid",
			email_verified: true,
			nonce: g.page.get("nonce"),
			...g.claims,
		};
		const data = `${encode({ alg: "RS256", kid: key.kid })}.${encode(claims)}`;
		const signature = sign("RSA-SHA256", Buffer.from(data), privateKey);
		if (g.badSignature) signature[0] ^= 1;
		return Response.json({
			...access,
			id_token: `${data}.${signature.toString("base64url")}`,
			refresh_token: "private-refresh",
			scope: g.page.get("scope"),
			...g.body,
		});
	});
	return g;
}

function browser(uri = callback) {
	const shown = Promise.withResolvers<URL>(),
		caught = Promise.withResolvers<string>(),
		pasted = Promise.withResolvers<string>();
	const hops: Hops = new Map();
	const interaction: CredentialInteraction = {
		signal: new AbortController().signal,
		catchRedirect: async () => ({ uri, wait: () => caught.promise }),
		notify(event) {
			if (event.type === "auth_url") shown.resolve(new URL(event.url));
		},
		prompt: () => pasted.promise,
	};
	return {
		shown: shown.promise,
		caught: caught.resolve,
		pasted: pasted.resolve,
		hops,
		start: (rounds: Round[]) => signIn(rounds, "", interaction, hops, next),
	};
}

it("binds the offline exchange to the exact callback and S256 verifier, never putting secrets in the URL", async (t) => {
	const g = google(t);
	await g.connect();
	assert.doesNotMatch(g.page.toString(), /private-|code_verifier|client_secret/);
	assert.equal(g.page.get("access_type"), "offline");
	assert.equal(g.page.get("code_challenge_method"), "S256");
	assert.equal(g.forms[0].get("redirect_uri"), callback);
	assert.equal(
		createHash("sha256").update(g.forms[0].get("code_verifier")!).digest("base64url"),
		g.page.get("code_challenge"),
	);
});

it("never exchanges a code for a mismatched, ambiguous or denied callback", async (t) => {
	const g = google(t);
	for (const change of [
		(u: URL) => {
			u.host = "other.example.invalid";
		},
		(u: URL) => {
			u.pathname = "/other";
		},
		(u: URL) => u.searchParams.set("state", "old"),
		(u: URL) => u.searchParams.append("state", "another"),
		(u: URL) => u.searchParams.append("code", "another"),
	])
		await assert.rejects(g.connect(round, change), problem("reauth"));
	await assert.rejects(
		g.connect(round, (u) => u.searchParams.set("error", "access_denied")),
		problem("permission"),
	);
	assert.equal(g.forms.length, 0);
});

it("Desktop needs loopback; a pasted and a caught redirect still exchange only once", async (t) => {
	const g = google(t),
		rounds = [{ ...round, client: desktop }];
	await assert.rejects(browser().start(rounds), problem("client"));
	const b = browser("http://127.0.0.1:5274/x/pi.auth/callback");
	const done = b.start(rounds),
		back = g.agree(await b.shown);
	b.pasted(back.href);
	b.caught(back.href);
	await done;
	assert.equal(g.forms.length, 1);
});

it("requires a signed, current identity for this client and nonce, with a verified email", async (t) => {
	const g = google(t);
	for (g.claims of [
		{ aud: "other" },
		{ iss: "other" },
		{ nonce: "wrong" },
		{ exp: 0 },
		{ sub: "" },
		{ email_verified: false },
	])
		await assert.rejects(g.connect(), problem("reauth"));
	g.claims = {};
	g.badSignature = true;
	await assert.rejects(g.connect(), problem("reauth"));
});

it("partial consent must still meet the purpose and cannot add unrequested scopes", async (t) => {
	const g = google(t);
	g.body = { scope: `openid ${mailScope} ${drive}` };
	assert.deepEqual((await g.connect({ ...round, scopes: [...scopes, sheets] }))[0].scopes, scopes);
	for (const scope of ["openid email", `${scopes.join(" ")} ${sheets}`]) {
		g.body = { scope };
		await assert.rejects(g.connect(), problem("permission"));
	}
});

it("consumes the Web hop once and binds both rounds by Google identity, not email", async (t) => {
	const g = google(t);
	for (const same of [true, false]) {
		const b = browser();
		g.claims = {};
		const done = b.start(pair);
		const first = await b.shown;
		const hop = b.hops.get(first.searchParams.get("state")!)!;
		const back = g.agree(first),
			second = new URL(await hop(back));
		assert.equal(b.hops.size, 0);
		await assert.rejects(hop(back), problem("reauth"));
		g.claims = same ? { email: "renamed@example.invalid" } : { sub: "another-id" };
		b.caught(g.agree(second).href);
		if (same) assert.equal((await done).length, 2);
		else await assert.rejects(done, problem("permission"));
	}
});

it("renewal preserves an omitted refresh token, reports rotation and rejects expanded permissions", async (t) => {
	let body: Record<string, unknown> = {};
	t.mock.method(globalThis, "fetch", async () => Response.json({ ...access, ...body }));
	const ask = () => renew(web, "private-refresh", undefined, scopes);
	assert.equal((await ask()).refresh, undefined);
	body = { refresh_token: "rotated" };
	assert.equal((await ask()).refresh, "rotated");
	body = { scope: `${drive} ${sheets}` };
	await assert.rejects(ask(), problem("permission"));
});

it("distinguishes revoked consent from temporary failure without exposing provider text", async (t) => {
	let status = 400;
	t.mock.method(globalThis, "fetch", async () =>
		Response.json({ error: "invalid_grant", error_description: "private-detail" }, { status }),
	);
	await assert.rejects(renew(web, "private-refresh"), problem("reauth"));
	status = 503;
	await assert.rejects(renew(web, "private-refresh"), problem("unavailable"));
});
