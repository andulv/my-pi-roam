// Microsoft Web authorization code flow. Only pi.auth's admitted callback can supply a code.
import { createHash, createPublicKey, randomBytes, verify } from "node:crypto";
import type { CredentialInteraction } from "@earendil-works/pi-roam/v1/server/auth";
import { MailError } from "./process.ts";

const authority = "https://login.microsoftonline.com";
const endpoint = `${authority}/common/oauth2/v2.0`;
const scope = "openid profile email offline_access https://outlook.office.com/IMAP.AccessAsUser.All";
export const guid = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i;
export type Client = { id: string; secret: string };
export type Target = { user: string; email: string; minutes: number };
export type Access = { token: string; until: number };
export type Grant = { target: Target; client: string; identity: string; refresh: string; access: Access };
const random = () => randomBytes(32).toString("base64url");
const text = (value: unknown) => (typeof value === "string" ? value : "");
type Json = Record<string, unknown>;
const record = (value: unknown): Json => (value && typeof value === "object" ? (value as Json) : {});

async function request(url: string, signal: AbortSignal, form?: Record<string, string>) {
	try {
		const response = await fetch(url, {
			...(form ? { method: "POST", body: new URLSearchParams(form) } : {}),
			redirect: "error",
			signal: AbortSignal.any([signal, AbortSignal.timeout(30000)]),
		});
		const body = record(await response.json());
		if (response.ok) return body;
		// Never forward Microsoft's error_description, a URL, a request, or an underlying exception.
		if (body.error === "invalid_client" || body.error === "unauthorized_client")
			throw new MailError(
				"Microsoft rejected the app. Check Microsoft Mail sign-in in Global settings and the client secret expiry.",
			);
		if (body.error === "invalid_grant" || body.error === "interaction_required" || body.error === "consent_required")
			throw new MailError("Microsoft requires a new sign-in. Reconnect this mailbox in Settings.");
	} catch (e) {
		if (e instanceof MailError) throw e;
	}
	throw new MailError("Could not complete the Microsoft request. Try again later.");
}
async function exchange(client: Client, fields: Record<string, string>, signal: AbortSignal) {
	const body = await request(`${endpoint}/token`, signal, {
		client_id: client.id,
		client_secret: client.secret,
		scope,
		...fields,
	});
	const token = text(body.access_token),
		refresh = text(body.refresh_token);
	const lifetime = Number(body.expires_in);
	if (
		!token ||
		Array.from(token).some((c) => c.charCodeAt(0) <= 32) ||
		text(body.token_type).toLowerCase() !== "bearer" ||
		!Number.isFinite(lifetime) ||
		lifetime <= 0
	)
		throw new MailError("Microsoft did not issue a valid access token.");
	if (
		body.scope &&
		!text(body.scope)
			.split(" ")
			.some((s) => /^(?:https:\/\/outlook\.office(?:365)?\.com\/)?IMAP\.AccessAsUser\.All$/i.test(s))
	)
		throw new MailError("Microsoft did not grant IMAP access. Check consent and reconnect.");
	return { access: { token, until: Date.now() + (lifetime - 120) * 1000 }, refresh, idToken: text(body.id_token) };
}

// Bind reconnects to an immutable tenant and user, never to a mutable display address.
async function identityOf(jwt: string, client: string, nonce: string, user: string, signal: AbortSignal) {
	const invalid = new MailError("Could not verify the Microsoft account. Sign in again.");
	try {
		const parts = jwt.split(".");
		if (parts.length !== 3) throw invalid;
		const decode = (s: string) => record(JSON.parse(Buffer.from(s, "base64url").toString()));
		const header = decode(parts[0]),
			claims = decode(parts[1]);
		const tid = text(claims.tid),
			oid = text(claims.oid),
			issuer = `${authority}/${tid}/v2.0`;
		if (
			header.alg !== "RS256" ||
			!text(header.kid) ||
			!guid.test(tid) ||
			!guid.test(oid) ||
			claims.iss !== issuer ||
			claims.aud !== client ||
			claims.nonce !== nonce ||
			!text(claims.sub) ||
			!(Number(claims.exp) > Date.now() / 1000) ||
			Number(claims.nbf) > Date.now() / 1000 + 60
		)
			throw invalid;
		const { keys } = await request(`${authority}/common/discovery/v2.0/keys`, signal);
		const key =
			Array.isArray(keys) &&
			keys
				.map(record)
				.find(
					(k) =>
						k.kid === header.kid &&
						k.kty === "RSA" &&
						k.use === "sig" &&
						text(k.issuer).replace("{tenantid}", tid) === issuer,
				);
		if (
			!key ||
			!verify(
				"RSA-SHA256",
				Buffer.from(`${parts[0]}.${parts[1]}`),
				createPublicKey({ format: "jwk", key: { kty: "RSA", n: text(key.n), e: text(key.e) } }),
				Buffer.from(parts[2], "base64url"),
			)
		)
			throw invalid;
		if (
			![claims.preferred_username, claims.email].some(
				(address) => text(address).toLowerCase() === user.toLowerCase(),
			)
		)
			throw new MailError(
				"The Microsoft account does not match the mailbox. Use its primary Microsoft sign-in address, not a display alias.",
			);
		return `${tid}:${oid}`;
	} catch (e) {
		throw e instanceof MailError ? e : invalid;
	}
}

export async function signIn(
	client: Client,
	target: Target,
	{ signal, catchRedirect, notify }: CredentialInteraction,
): Promise<Grant> {
	const state = random(),
		verifier = random(),
		nonce = random();
	const redirect = await catchRedirect?.({ accepts: { type: "any" }, signal, state });
	if (!redirect) throw new MailError("Open Pi at its registered localhost or HTTPS address to sign in.");
	const page = new URL(`${endpoint}/authorize`);
	page.search = new URLSearchParams({
		client_id: client.id,
		redirect_uri: redirect.uri,
		response_type: "code",
		response_mode: "query",
		scope,
		state,
		nonce,
		login_hint: target.user,
		code_challenge: createHash("sha256").update(verifier).digest("base64url"),
		code_challenge_method: "S256",
	}).toString();
	notify({ type: "auth_url", url: page.href });
	const back = new URL(await redirect.wait());
	const code = back.searchParams.get("code");
	if (
		back.origin + back.pathname !== redirect.uri ||
		back.searchParams.get("state") !== state ||
		!code ||
		back.searchParams.has("error")
	)
		throw new MailError("Microsoft sign-in was refused or cancelled. No changes were made.");
	const { access, refresh, idToken } = await exchange(
		client,
		{ grant_type: "authorization_code", code, code_verifier: verifier, redirect_uri: redirect.uri },
		signal,
	);
	if (!refresh) throw new MailError("Microsoft did not grant offline access. Check consent and try again.");
	const identity = await identityOf(idToken, client.id, nonce, target.user, signal);
	return { target, client: client.id, identity, access, refresh };
}

export async function renew(client: Client, refresh: string, signal: AbortSignal) {
	const next = await exchange(client, { grant_type: "refresh_token", refresh_token: refresh }, signal);
	return { access: next.access, refresh: next.refresh || refresh };
}
