import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { it, type TestContext } from "node:test";
import type { AuthRedirectRequest } from "@earendil-works/pi-roam/v1";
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

it("reads one downloaded client, not arbitrary JSON, and never echoes the input", () => {
	const fields = { client_id: web.id, client_secret: web.secret };
	assert.deepEqual(readClient(JSON.stringify({ web: { ...fields, redirect_uris: [callback] } })), web);
	assert.deepEqual(readClient(JSON.stringify({ installed: fields })), desktop);
	for (const file of [
		"private-broken",
		"null",
		"{}",
		JSON.stringify({ installed: fields, web: fields }),
		JSON.stringify({ web: { ...fields, client_id: "private-wrong" } }),
		JSON.stringify({ installed: { client_id: web.id } }),
		JSON.stringify({ web: { ...fields, redirect_uris: [123] } }),
	])
		assert.throws(() => readClient(file), problem("client"));
});

/** Pi's single-use catcher, and the other way to give the same address to a standalone round. */
function browser(uri = callback) {
	const controller = new AbortController();
	const shown = Promise.withResolvers<URL>();
	const caught = Promise.withResolvers<string>();
	const pasted = Promise.withResolvers<string>();
	const reserved: AuthRedirectRequest[] = [];
	const hops: Hops = new Map();
	const interaction: CredentialInteraction = {
		signal: controller.signal,
		catchRedirect: async (request) => {
			reserved.push(request);
			return {
				uri,
				wait() {
					request.signal.addEventListener("abort", () => caught.reject(new Error("private-cancel")), {
						once: true,
					});
					return caught.promise;
				},
			};
		},
		notify(event) {
			if (event.type === "auth_url") shown.resolve(new URL(event.url));
		},
		prompt: () => pasted.promise,
	};
	return {
		controller,
		interaction,
		reserved,
		hops,
		shown: shown.promise,
		caught: caught.resolve,
		pasted: pasted.resolve,
		start: (rounds: Round[] = [round]) => signIn(rounds, "suggested@example.invalid", interaction, hops, next),
	};
}

/** Stand in only for Google's web endpoints. Sign synthetic claims with the nonce from the actual authorization URL. */
function google(t: TestContext) {
	const requests: { url: string; init: RequestInit }[] = [];
	let page = new URLSearchParams();
	const mock = {
		requests,
		keys: () => Response.json({ keys: [key] }),
		header: {} as Record<string, unknown>,
		claims: {} as Record<string, unknown>,
		body: {} as Record<string, unknown>,
		agree(url: URL) {
			page = url.searchParams;
			const back = new URL(page.get("redirect_uri")!);
			back.search = new URLSearchParams({ state: page.get("state")!, code: "private-code" }).toString();
			return back;
		},
		async single(current = round) {
			const b = browser();
			const done = b.start([current]);
			b.caught(mock.agree(await b.shown).href);
			return done;
		},
	};
	t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
		requests.push({ url, init });
		if (url === "https://www.googleapis.com/oauth2/v3/certs") return mock.keys();
		const claims = {
			iss: "https://accounts.google.com",
			aud: page.get("client_id"),
			sub: "stable-id",
			exp: Date.now() / 1000 + 300,
			email: "verified@example.invalid",
			email_verified: true,
			nonce: page.get("nonce"),
			...mock.claims,
		};
		const data = `${encode({ alg: "RS256", kid: key.kid, ...mock.header })}.${encode(claims)}`;
		const signature = sign("RSA-SHA256", Buffer.from(data), privateKey).toString("base64url");
		return Response.json({
			...access,
			id_token: `${data}.${signature}`,
			refresh_token: "private-refresh",
			scope: page.get("scope"),
			...mock.body,
		});
	});
	return mock;
}

it("reserves the exact callback first and binds an offline code to the client, redirect and S256 verifier", async (t) => {
	const g = google(t),
		b = browser();
	const now = Date.now();
	const done = b.start();
	const page = await b.shown;
	const params = page.searchParams;
	assert.equal(page.origin + page.pathname, "https://accounts.google.com/o/oauth2/v2/auth");
	assert.doesNotMatch(page.href, /private-|code_verifier|client_secret/);
	assert.equal(params.get("response_type"), "code");
	assert.equal(params.get("access_type"), "offline");
	assert.equal(params.get("prompt"), "consent");
	assert.equal(params.get("login_hint"), "suggested@example.invalid");
	assert.equal(params.get("client_id"), web.id);
	assert.equal(params.get("scope"), scopes.join(" "));
	assert.equal(params.get("redirect_uri"), callback);
	assert.equal(params.get("code_challenge_method"), "S256");
	assert.ok(params.get("nonce") && params.get("state"));
	assert.notEqual(params.get("nonce"), params.get("state"));
	assert.equal(params.get("state"), b.reserved[0].state);
	assert.equal(b.reserved[0].accepts.type, "any");
	b.caught(g.agree(page).href);
	const [grant] = await done;
	assert.ok(b.reserved[0].signal.aborted);
	assert.deepEqual(
		g.requests.map(({ url }) => url),
		["https://oauth2.googleapis.com/token", "https://www.googleapis.com/oauth2/v3/certs"],
	);
	for (const { init } of g.requests) assert.equal(init.redirect, "error");
	const form = g.requests[0].init.body as URLSearchParams;
	assert.equal(form.get("grant_type"), "authorization_code");
	assert.equal(form.get("client_id"), web.id);
	assert.equal(form.get("client_secret"), web.secret);
	assert.equal(form.get("code"), "private-code");
	assert.equal(form.get("redirect_uri"), callback);
	assert.equal(
		createHash("sha256").update(form.get("code_verifier")!).digest("base64url"),
		params.get("code_challenge"),
	);
	assert.deepEqual(grant, {
		client: web.id,
		identity: "stable-id",
		email: "verified@example.invalid",
		scopes,
		access: { token: access.access_token, until: grant.access.until },
		refresh: "private-refresh",
	});
	assert.ok(grant.access.until >= now + 3540000 && grant.access.until < now + 3600000);
});

it("does not sign in without Pi's callback or fall back to some other app's loopback return", async () => {
	const absent = browser();
	delete absent.interaction.catchRedirect;
	await assert.rejects(absent.start(), problem("client"));
	for (const redirects of [
		[],
		["http://localhost:1234/other"],
		[`${callback}/`],
		[callback.replace("https:", "http:")],
	]) {
		const b = browser();
		await assert.rejects(b.start([{ ...round, client: { ...web, redirects } }]), problem("client"));
		assert.ok(b.reserved[0].signal.aborted);
	}
	await assert.rejects(browser().start([{ ...round, client: desktop }]), problem("client"));
});

it("accepts a pasted Desktop callback only on Pi's own loopback address and exchanges at most once", async (t) => {
	const g = google(t),
		b = browser("http://127.0.0.1:5274/x/pi.auth/callback");
	const done = b.start([{ ...round, client: desktop }]);
	const back = g.agree(await b.shown);
	assert.equal(b.reserved[0].accepts.type, "loopback");
	b.pasted(back.href);
	b.caught(back.href);
	assert.equal((await done)[0].identity, "stable-id");
	assert.equal(g.requests.length, 2);
});

it("checks the whole redirect and unique state on either path, without sending a code after a denial", async (t) => {
	const g = google(t);
	for (const change of [
		(url: URL) => {
			url.host = "other.example.invalid";
		},
		(url: URL) => {
			url.pathname = "/other";
		},
		(url: URL) => url.searchParams.set("state", "private-old"),
		(url: URL) => url.searchParams.append("state", "private-extra"),
		(url: URL) => url.searchParams.append("code", "private-extra"),
		(url: URL) => url.searchParams.set("iss", "another-issuer"),
	]) {
		const b = browser();
		const done = b.start();
		const back = g.agree(await b.shown);
		change(back);
		b.pasted(back.href);
		await assert.rejects(done, problem("reauth"));
	}
	const b = browser();
	const done = b.start();
	const back = g.agree(await b.shown);
	back.searchParams.set("error", "access_denied");
	back.searchParams.set("error_description", "private-detail");
	b.caught(back.href);
	await assert.rejects(done, problem("permission"));
	assert.equal(g.requests.length, 0);
});

it("requires Google's RS256 signature, this issuer, audience, nonce, live expiry, sub and verified email", async (t) => {
	const g = google(t);
	for (const claims of [
		{ nonce: "private-wrong" },
		{ aud: "other" },
		{ azp: "other" },
		{ iss: "https://evil.invalid" },
		{ exp: 0 },
		{ nbf: Date.now() / 1000 + 120 },
		{ exp: "9999999999" },
		{ sub: "" },
		{ email_verified: false },
		{ email_verified: "true" },
		{ email: "" },
	]) {
		g.claims = claims;
		await assert.rejects(g.single(), problem("reauth"));
	}
	g.claims = {};
	for (const header of [{ alg: "none" }, { alg: "HS256" }, { kid: "other" }, { crit: ["unsupported"] }]) {
		g.header = header;
		await assert.rejects(g.single(), problem("reauth"));
	}
	g.header = {};
	g.keys = () =>
		Response.json({
			keys: [{ ...key, ...generateKeyPairSync("rsa", { modulusLength: 2048 }).publicKey.export({ format: "jwk" }) }],
		});
	await assert.rejects(g.single(), problem("reauth"));
	g.keys = () => new Response("private-outage", { status: 503 });
	await assert.rejects(g.single(), problem("unavailable"));
});

it("allows Google's email alias and partial consent only for requested scopes that still meet the purpose", async (t) => {
	const g = google(t);
	g.claims = { iss: "accounts.google.com" };
	g.body = { scope: `openid ${mailScope} ${drive}` };
	assert.deepEqual((await g.single({ ...round, scopes: [...scopes, sheets] }))[0].scopes, scopes);
	for (const scope of [undefined, "openid email", `openid ${drive}`, `${scopes.join(" ")} ${sheets}`]) {
		g.body = { scope };
		await assert.rejects(g.single(), problem("permission"));
	}
	g.body = { refresh_token: "" };
	await assert.rejects(g.single(), problem("reauth"));
});

it("routes a Web pair through the first hop once, with two fresh rounds bound by sub rather than email", async (t) => {
	const g = google(t);
	for (const different of [false, true]) {
		const b = browser();
		g.claims = {};
		const done = b.start(pair);
		const first = await b.shown;
		assert.equal(first.searchParams.get("redirect_uri"), origin + next);
		const hop = b.hops.get(first.searchParams.get("state")!)!;
		const back = g.agree(first);
		const following = hop(back);
		assert.equal(b.hops.size, 0);
		await assert.rejects(hop(back), problem("reauth"));
		const second = new URL(await following);
		assert.equal(second.searchParams.get("login_hint"), "verified@example.invalid");
		assert.equal(second.searchParams.get("redirect_uri"), callback);
		assert.equal(second.searchParams.get("state"), b.reserved[0].state);
		for (const field of ["client_id", "state", "nonce", "code_challenge"])
			assert.notEqual(first.searchParams.get(field), second.searchParams.get(field));
		g.claims = different ? { sub: "other-id" } : { email: "renamed@example.invalid" };
		b.caught(g.agree(second).href);
		if (different) await assert.rejects(done, problem("permission"));
		else assert.equal((await done).length, 2);
	}
});

it("uses two ordinary Pi callbacks when the optional first hop isn't registered", async (t) => {
	const g = google(t),
		b = browser();
	const pages: URL[] = [];
	b.interaction.notify = (event) => {
		if (event.type === "auth_url") pages.push(new URL(event.url));
	};
	b.interaction.catchRedirect = async () => ({ uri: callback, wait: async () => g.agree(pages.at(-1)!).href });
	const grants = await b.start([{ ...round, client: { ...web, id: pair[0].client.id } }, round]);
	assert.deepEqual(
		grants.map(({ client }) => client),
		pair.map(({ client }) => client.id),
	);
	assert.deepEqual(
		pages.map(({ searchParams }) => searchParams.get("redirect_uri")),
		[callback, callback],
	);
	assert.equal(b.hops.size, 0);
});

it("rejects a hop from another origin and drops a pending one on cancellation", async (t) => {
	const g = google(t);
	for (const cancel of [false, true]) {
		const b = browser();
		const done = b.start(pair);
		const first = await b.shown;
		const hop = b.hops.get(first.searchParams.get("state")!)!;
		const back = g.agree(first);
		if (cancel) b.controller.abort();
		else {
			back.host = "other.example.invalid";
			const failure = await hop(back);
			assert.doesNotMatch(failure, /private-/);
			b.caught(failure);
		}
		await assert.rejects(done, problem(cancel ? "unavailable" : "reauth"));
		assert.equal(b.hops.size, 0);
		await assert.rejects(hop(back), problem("reauth"));
	}
	assert.equal(g.requests.length, 0);
});

it("renews offline, reports a rotated refresh token only when provided, and rejects expanded scopes", async (t) => {
	let response: Record<string, unknown> = {};
	let sent: RequestInit = {};
	t.mock.method(globalThis, "fetch", async (_url: string, init: RequestInit) => {
		sent = init;
		return Response.json({ ...access, ...response });
	});
	await assert.rejects(
		renew(web, "private-refresh", AbortSignal.abort(new Error("private-cancel")), scopes),
		problem("unavailable"),
	);
	assert.deepEqual(sent, {});
	const ask = () => renew(web, "private-refresh", undefined, scopes);
	const first = await ask();
	assert.equal(first.access.token, access.access_token);
	assert.equal(first.refresh, undefined);
	assert.equal(sent.redirect, "error");
	assert.deepEqual(Object.fromEntries(sent.body as URLSearchParams), {
		grant_type: "refresh_token",
		client_id: web.id,
		client_secret: web.secret,
		refresh_token: "private-refresh",
	});
	response = { refresh_token: "private-rotated", scope: `openid ${mailScope} ${drive}` };
	assert.equal((await ask()).refresh, "private-rotated");
	response = { scope: `${drive} ${sheets}` };
	await assert.rejects(ask(), problem("permission"));
	await assert.rejects(renew(web, "private-refresh"), problem("permission"));
	for (const bad of [{ access_token: "" }, { expires_in: -1 }, { token_type: "Basic" }, { refresh_token: "" }]) {
		response = bad;
		await assert.rejects(ask(), problem("unavailable"));
	}
});

it("classifies token endpoint failures without disclosing credentials or provider-controlled text", async (t) => {
	let reply: () => Response;
	t.mock.method(globalThis, "fetch", async () => reply());
	for (const [error, status, code] of [
		["invalid_grant", 400, "reauth"],
		["client_user_mismatch", 400, "permission"],
		["org_internal", 400, "permission"],
		["admin_policy_enforced", 400, "permission"],
		["invalid_client", 401, "client"],
		["redirect_uri_mismatch", 400, "client"],
		["private-error", 400, "unavailable"],
		["invalid_grant", 429, "unavailable"],
		["invalid_grant", 500, "unavailable"],
	] as const) {
		reply = () => Response.json({ error, error_description: "private-token" }, { status });
		await assert.rejects(renew(web, "private-refresh"), problem(code));
	}
	reply = () => {
		throw new Error("private-network");
	};
	await assert.rejects(renew(web, "private-refresh"), problem("unavailable"));
});
