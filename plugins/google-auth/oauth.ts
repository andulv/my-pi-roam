// Google OAuth: only Pi's own admitted callback, or a first hop on that same origin, can finish a round.
import { createHash, createPublicKey, randomBytes, verify } from "node:crypto";
import { type CredentialInteraction, OAUTH_CALLBACK_PATH } from "@earendil-works/pi-roam/v1/server/auth";
import type { Access, Failure } from "./contract.server.ts";

export type { Access };
export type Client = {
	readonly id: string;
	readonly secret: string;
	readonly web: boolean;
	readonly redirects: string[];
};
export type Grant = {
	readonly client: string;
	readonly identity: string;
	readonly email: string;
	readonly refresh: string;
	readonly access: Access;
	readonly scopes: string[];
};

/** Only our own words may reach the person, never a Google response or a credential. */
export class GoogleProblem extends Error {
	readonly code: Failure;
	constructor(message: string, code: Failure = "unavailable") {
		super(message);
		this.code = code;
	}
}

type Json = Record<string, unknown>;
const record = (v: unknown): Json => (v && typeof v === "object" && !Array.isArray(v) ? (v as Json) : {});
const text = (v: unknown) => (typeof v === "string" ? v : "");
const random = () => randomBytes(32).toString("base64url");

/** Reads the OAuth client's Download JSON file. No endpoints in the file are trusted. */
export function readClient(file: string): Client {
	const invalid = new GoogleProblem(
		"Choose the JSON file downloaded for a Google Web or Desktop OAuth client.",
		"client",
	);
	let given: Json;
	try {
		given = record(JSON.parse(file));
	} catch {
		throw invalid;
	}
	const web = "web" in given;
	if (web && "installed" in given) throw invalid;
	const client = record(web ? given.web : given.installed);
	const id = text(client.client_id);
	const secret = text(client.client_secret);
	const redirects = client.redirect_uris ?? [];
	if (
		!/^[\w-]+\.apps\.googleusercontent\.com$/.test(id) ||
		!/^\S+$/.test(secret) ||
		!Array.isArray(redirects) ||
		!redirects.every((uri) => typeof uri === "string" && URL.canParse(uri))
	)
		throw invalid;
	return { id, secret, web, redirects };
}

function refused(error: unknown): GoogleProblem {
	switch (error) {
		case "invalid_grant":
		case "interaction_required":
		case "consent_required":
			return new GoogleProblem("Google no longer accepts this sign-in. Connect the account again.", "reauth");
		case "invalid_client":
		case "unauthorized_client":
		case "deleted_client":
		case "unverified_client":
		case "redirect_uri_mismatch":
			return new GoogleProblem(
				"Google refused this app. Check the Google app registration, secret and redirect URIs.",
				"client",
			);
		case "client_user_mismatch":
			return new GoogleProblem(
				"This Personal app only works for the account that created it. Choose another registration or ask your site admin.",
				"permission",
			);
		case "org_internal":
			return new GoogleProblem(
				"This app is internal to a Google Workspace organization. Use an account in that organization or choose another registration.",
				"permission",
			);
		case "admin_policy_enforced":
			return new GoogleProblem(
				"This Google account's organization doesn't allow this sign-in. Check with its administrator.",
				"permission",
			);
		case "invalid_scope":
		case "access_denied":
			return new GoogleProblem("Google didn't give access. Nothing was changed.", "permission");
		default:
			return new GoogleProblem("Google didn't finish signing in. Try again later.");
	}
}

/** The only two back-channel destinations. Never follow a redirect with a secret, code or token. */
async function request(signal?: AbortSignal, form?: Record<string, string>): Promise<Json> {
	const unavailable = new GoogleProblem(
		form
			? "Google sign-in is temporarily unavailable. Try again later."
			: "Pi couldn't get Google's verification keys. Try again later.",
	);
	let response: Response;
	let answer: Json;
	try {
		signal?.throwIfAborted();
		const limit = AbortSignal.timeout(30_000);
		response = await fetch(
			form ? "https://oauth2.googleapis.com/token" : "https://www.googleapis.com/oauth2/v3/certs",
			{
				...(form && { method: "POST", body: new URLSearchParams(form) }),
				redirect: "error",
				signal: signal ? AbortSignal.any([signal, limit]) : limit,
			},
		);
		answer = record(await response.json());
		signal?.throwIfAborted();
	} catch {
		throw unavailable;
	}
	if (response.status === 429 || response.status >= 500) throw unavailable;
	if (!response.ok || answer.error !== undefined) throw form ? refused(answer.error) : unavailable;
	if (!form && (!Array.isArray(answer.keys) || !answer.keys.length)) throw unavailable;
	return answer;
}

function accessOf(body: Json): Access {
	const token = text(body.access_token);
	const lifetime = body.expires_in;
	if (
		!/^[!-~]+$/.test(token) ||
		text(body.token_type).toLowerCase() !== "bearer" ||
		typeof lifetime !== "number" ||
		!Number.isSafeInteger(lifetime) ||
		lifetime <= 0
	)
		throw new GoogleProblem("Google didn't issue a valid access token. Try again.");
	// Renew up to a minute early, so that a token doesn't run out on its way.
	return { token, until: Date.now() + (lifetime - Math.min(60, lifetime / 10)) * 1000 };
}

const canonical = (scope: string) => (scope === "https://www.googleapis.com/auth/userinfo.email" ? "email" : scope);
function granted(value: unknown, requested: readonly string[]): string[] {
	const allowed = requested.map(canonical);
	const scopes = text(value).trim().split(/ +/).map(canonical);
	if (scopes.some((scope) => !scope || !allowed.includes(scope)))
		throw new GoogleProblem(
			"Google returned different permissions than requested. Check the app's access and reconnect.",
			"permission",
		);
	return scopes;
}

export async function renew(
	client: Client,
	refresh: string,
	signal?: AbortSignal,
	scopes?: readonly string[],
): Promise<{ access: Access; refresh?: string }> {
	if (!/^\S+$/.test(refresh)) throw refused("invalid_grant");
	const body = await request(signal, {
		grant_type: "refresh_token",
		client_id: client.id,
		client_secret: client.secret,
		refresh_token: refresh,
	});
	// An omitted scope means unchanged access. An explicit one must be within the grant's allow-list.
	if (body.scope !== undefined) granted(body.scope, scopes ?? []);
	const access = accessOf(body);
	if (body.refresh_token === undefined) return { access };
	if (!/^\S+$/.test(text(body.refresh_token)))
		throw new GoogleProblem("Google didn't issue a valid renewal. Try again.");
	return { access, refresh: text(body.refresh_token) };
}

const issuer = (iss: unknown) => iss === "https://accounts.google.com" || iss === "accounts.google.com";

/** Trust only Google's signing keys and this client's nonce-bound ID token. Email can change; sub cannot. */
async function identityOf(jwt: string, client: string, nonce: string, signal: AbortSignal) {
	const invalid = new GoogleProblem("Pi couldn't verify the Google account. Sign in again.", "reauth");
	try {
		const parts = jwt.split(".");
		if (parts.length !== 3 || !parts.every((part) => /^[\w-]+$/.test(part))) throw invalid;
		const [header, payload, signature] = parts;
		const decode = (part: string) => record(JSON.parse(Buffer.from(part, "base64url").toString()));
		const { alg, kid, crit } = decode(header);
		const bytes = Buffer.from(signature, "base64url");
		if (alg !== "RS256" || !text(kid) || crit !== undefined || bytes.toString("base64url") !== signature)
			throw invalid;
		const { keys } = await request(signal);
		const key =
			Array.isArray(keys) &&
			keys
				.map(record)
				.find(
					(k) =>
						k.kid === kid &&
						k.kty === "RSA" &&
						(k.alg === undefined || k.alg === alg) &&
						(k.use === undefined || k.use === "sig"),
				);
		if (
			!key ||
			!verify(
				"RSA-SHA256",
				Buffer.from(`${header}.${payload}`),
				createPublicKey({ format: "jwk", key: { kty: "RSA", n: text(key.n), e: text(key.e) } }),
				bytes,
			)
		)
			throw invalid;
		const claims = decode(payload);
		const now = Date.now() / 1000;
		const identity = text(claims.sub);
		const email = text(claims.email);
		if (
			!issuer(claims.iss) ||
			claims.aud !== client ||
			(claims.azp !== undefined && claims.azp !== client) ||
			claims.nonce !== nonce ||
			typeof claims.exp !== "number" ||
			!Number.isFinite(claims.exp) ||
			claims.exp <= now ||
			(claims.nbf !== undefined && (typeof claims.nbf !== "number" || claims.nbf > now)) ||
			!/^\S+$/.test(identity) ||
			claims.email_verified !== true ||
			!/^[^@\s]+@[^@\s]+$/.test(email)
		)
			throw invalid;
		return { identity, email };
	} catch (error) {
		throw error instanceof GoogleProblem ? error : invalid;
	}
}

/** One client's sign-in: what access to ask for and how much the person must leave ticked. */
export type Round = {
	readonly client: Client;
	readonly scopes: readonly string[];
	readonly enough: (granted: readonly string[]) => boolean;
};
export type Hops = Map<string, (address: URL) => Promise<string>>;

function begin({ client, enough, scopes }: Round, signal: AbortSignal) {
	const state = random();
	const verifier = random();
	const nonce = random();
	return {
		state,
		page(redirect: string, email: string) {
			const page = new URL("https://accounts.google.com/o/oauth2/v2/auth");
			page.search = new URLSearchParams({
				client_id: client.id,
				redirect_uri: redirect,
				response_type: "code",
				scope: scopes.join(" "),
				// Both are needed for offline access, also when somebody connects again.
				access_type: "offline",
				prompt: "consent",
				state,
				nonce,
				code_challenge: createHash("sha256").update(verifier).digest("base64url"),
				code_challenge_method: "S256",
				...(email ? { login_hint: email } : {}),
			}).toString();
			return page.href;
		},
		async finish(redirect: string, back: URL | null): Promise<Grant> {
			const query = back?.searchParams;
			if (
				signal.aborted ||
				!back ||
				back.username ||
				back.password ||
				back.hash ||
				back.origin + back.pathname !== redirect ||
				!query ||
				query.size !== new Set(query.keys()).size ||
				query.get("state") !== state ||
				(query.has("iss") && !issuer(query.get("iss")))
			)
				throw new GoogleProblem("That address isn't from this sign-in. Start again in the same browser.", "reauth");
			if (query.has("error")) throw refused(query.get("error"));
			const code = query.get("code");
			if (!code) throw refused("access_denied");
			const body = await request(signal, {
				grant_type: "authorization_code",
				client_id: client.id,
				client_secret: client.secret,
				code,
				redirect_uri: redirect,
				code_verifier: verifier,
			});
			const refresh = text(body.refresh_token);
			if (!/^\S+$/.test(refresh))
				throw new GoogleProblem("Google didn't grant offline access. Sign in again.", "reauth");
			const access = accessOf(body);
			const given = granted(body.scope, scopes);
			if (!given.includes("openid") || !given.includes("email") || !enough(given))
				throw new GoogleProblem(
					"Some access wasn't ticked on Google's page. Try again and leave the boxes ticked.",
					"permission",
				);
			const account = await identityOf(text(body.id_token), client.id, nonce, signal);
			return { ...account, refresh, access, scopes: given, client: client.id };
		},
	};
}

/** Never substitute an unrelated local listener (e.g. one registered for a different app). */
async function reserve(client: Client, state: string, { catchRedirect }: CredentialInteraction, signal: AbortSignal) {
	const caught = await catchRedirect?.({ accepts: { type: client.web ? "any" : "loopback" }, state, signal });
	signal.throwIfAborted();
	const url = caught && URL.parse(caught.uri);
	const local =
		url && url.protocol === "http:" && (url.hostname === "localhost" || url.hostname === "127.0.0.1") && url.port;
	if (
		!caught ||
		!url ||
		caught.uri !== url.origin + OAUTH_CALLBACK_PATH ||
		!(local || (client.web && url.protocol === "https:")) ||
		(client.web && !client.redirects.includes(caught.uri))
	)
		throw new GoogleProblem(
			client.web
				? "Register Pi's exact callback URL in Google Cloud and edit the redirect URIs in Pi."
				: "Open Pi at its local localhost or 127.0.0.1 address to sign in with a Desktop client.",
			"client",
		);
	return caught;
}

/** The backend supplies one attempt signal covering cancellation, the deadline and plugin reload. */
export async function signIn(
	rounds: readonly Round[],
	email: string,
	interaction: CredentialInteraction,
	hops: Hops,
	nextPath: string,
): Promise<Grant[]> {
	try {
		const [first, second] = rounds;
		if (!first || rounds.length > 2) throw new GoogleProblem("Choose one or two Google app registrations.", "client");
		const both =
			second &&
			first.client.web &&
			second.client.web &&
			(await inOneGo(first, second, email, interaction, hops, nextPath));
		const grants = both || [];
		if (!both) for (const round of rounds) grants.push(await alone(round, grants[0]?.email ?? email, interaction));
		if (grants.some((grant) => grant.identity !== grants[0].identity))
			throw new GoogleProblem(
				"You chose two different Google accounts. Choose the same one both times.",
				"permission",
			);
		interaction.signal.throwIfAborted();
		return grants;
	} catch (error) {
		throw error instanceof GoogleProblem ? error : new GoogleProblem("Google sign-in ended. Please try again.");
	}
}

/** The first return leads straight to the second client's page at Google, or back to Pi to report a failure. */
async function inOneGo(
	first: Round,
	second: Round,
	email: string,
	interaction: CredentialInteraction,
	hops: Hops,
	nextPath: string,
): Promise<Grant[] | undefined> {
	const over = new AbortController();
	const signal = AbortSignal.any([interaction.signal, over.signal]);
	const one = begin(first, signal);
	const two = begin(second, signal);
	try {
		const caught = await reserve(second.client, two.state, interaction, signal);
		const next = new URL(nextPath, caught.uri);
		if (next.href !== new URL(caught.uri).origin + nextPath || !first.client.redirects.includes(next.href))
			return undefined;
		let used = false;
		let before: Grant | undefined;
		let problem: unknown;
		hops.set(one.state, async (address) => {
			if (used || signal.aborted) throw new GoogleProblem("This sign-in has ended. Start again.", "reauth");
			used = true;
			hops.delete(one.state);
			try {
				before = await one.finish(next.href, address);
				return two.page(caught.uri, before.email);
			} catch (error) {
				problem = error;
				return `${caught.uri}?${new URLSearchParams({ state: two.state, error: "access_denied" })}`;
			}
		});
		interaction.notify({ type: "auth_url", url: one.page(next.href, email) });
		const back = URL.parse(await caught.wait());
		if (problem) throw problem;
		if (!before) throw refused("access_denied");
		interaction.notify({ type: "progress", message: "Finishing signing in…" });
		return [before, await two.finish(caught.uri, back)];
	} finally {
		hops.delete(one.state);
		over.abort();
	}
}

async function alone(round: Round, email: string, interaction: CredentialInteraction): Promise<Grant> {
	const over = new AbortController();
	const signal = AbortSignal.any([interaction.signal, over.signal]);
	const one = begin(round, interaction.signal);
	try {
		const caught = await reserve(round.client, one.state, interaction, signal);
		interaction.notify({ type: "auth_url", url: one.page(caught.uri, email) });
		const pasted = interaction.prompt({
			type: "manual_code",
			message: "If the page can't be opened after signing in, paste its address here.",
			placeholder: caught.uri,
			signal,
		});
		const back = await Promise.race([caught.wait(), pasted]);
		over.abort();
		interaction.notify({ type: "progress", message: "Finishing signing in…" });
		return await one.finish(caught.uri, URL.parse(back.trim()));
	} finally {
		over.abort();
	}
}
