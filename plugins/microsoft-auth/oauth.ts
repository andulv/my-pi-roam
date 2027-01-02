// Microsoft Web authorization code flow. Only pi.auth's admitted callback can supply a code.
import { createHash, createPublicKey, randomBytes, verify } from "node:crypto";
import type { CredentialInteraction } from "@earendil-works/pi-roam/v1/server/auth";
import type { Purpose } from "./contract.server.ts";
import { guid } from "./validation.ts";

export class MicrosoftProblem extends Error {}

const authority = "https://login.microsoftonline.com";
const endpoint = `${authority}/common/oauth2/v2.0`;
const imap = "openid profile email offline_access https://outlook.office.com/IMAP.AccessAsUser.All";
const scopes = {
	imap,
	"imap-smtp": `${imap} https://outlook.office.com/SMTP.Send`,
	"outlook-contacts": "openid profile email offline_access https://graph.microsoft.com/Contacts.ReadWrite",
	"outlook-calendar": "openid profile email offline_access https://graph.microsoft.com/Calendars.ReadWrite",
} satisfies Record<Purpose, string>;

export type Client = { id: string; secret: string };
const random = () => randomBytes(32).toString("base64url");
const text = (value: unknown) => (typeof value === "string" ? value : "");
type Json = Record<string, unknown>;
const record = (value: unknown): Json => (value && typeof value === "object" ? (value as Json) : {});

// Token errors can echo credentials. Only display our own text and recognized Microsoft codes.
function appFailure(body: Json): string | undefined {
	const codes = Array.isArray(body.error_codes) ? body.error_codes : [];
	const code = codes[0] ?? /^AADSTS(\d+):/.exec(text(body.error_description))?.[1];
	switch (code) {
		case 7000215:
		case "7000215":
			return "Microsoft rejected the client secret (AADSTS7000215). In the Microsoft app registration, save the full secret Value for this app, not its Secret ID.";
		case 7000222:
		case "7000222":
			return "The Microsoft client secret has expired (AADSTS7000222). Create a new secret and update the Microsoft app registration.";
		case 7000218:
		case "7000218":
			return "Microsoft did not receive the required app credential (AADSTS7000218). Check the Web app and client secret in the Microsoft app registration.";
		case 700025:
		case "700025":
			return "Microsoft treated this as a public client (AADSTS700025). Register Pi’s callback under Web, not Mobile or Desktop.";
		case 700016:
		case "700016":
			return "Microsoft could not find the application in this directory (AADSTS700016). Check the application ID and supported account types.";
		case 65001:
		case "65001":
			return "Microsoft requires consent (AADSTS65001). Check the delegated permissions and your organization’s consent policy.";
		case 65004:
		case "65004":
			return "Microsoft consent was declined (AADSTS65004). Nothing was changed.";
		case 53003:
		case "53003":
			return "Your organization’s access policy blocked sign-in (AADSTS53003). Contact your Microsoft administrator.";
		case 70011:
		case "70011":
			return "Microsoft rejected the requested permissions (AADSTS70011). Check the app’s delegated permissions.";
		case 50020:
		case "50020":
			return "This account cannot use this directory (AADSTS50020). Check supported account types or choose a different Microsoft account.";
		case 50011:
		case "50011":
			return "Microsoft rejected the redirect URI (AADSTS50011). Open Pi at the exact host registered for the Web callback.";
	}
	if (body.error === "unauthorized_client")
		return "Microsoft did not authorize this app (unauthorized_client). Check the registration’s supported account types and Web platform.";
	if (body.error === "invalid_client")
		return "Microsoft rejected the app credentials (invalid_client). Check the application ID and full client secret Value in the Microsoft app registration.";
	return undefined;
}

async function request(url: string, signal: AbortSignal, form?: Record<string, string>) {
	try {
		const response = await fetch(url, {
			...(form ? { method: "POST", body: new URLSearchParams(form) } : {}),
			redirect: "error",
			signal: AbortSignal.any([signal, AbortSignal.timeout(30000)]),
		});
		if (response.status === 429)
			throw new MicrosoftProblem("Microsoft is limiting requests. Wait a few minutes before trying again.");
		if (response.status >= 500)
			throw new MicrosoftProblem("Microsoft sign-in is temporarily unavailable. Try again later.");
		const body = record(await response.json());
		if (response.ok) return body;
		const reason = appFailure(body);
		if (reason) throw new MicrosoftProblem(reason);
		if (body.error === "invalid_grant" && form?.grant_type === "authorization_code")
			throw new MicrosoftProblem(
				"Microsoft did not accept this sign-in code. Start sign-in again and finish it in the same browser.",
			);
		if (body.error === "invalid_grant" || body.error === "interaction_required" || body.error === "consent_required")
			throw new MicrosoftProblem(
				form?.scope === scopes["outlook-calendar"]
					? "Microsoft requires a new sign-in. Reconnect this calendar."
					: form?.scope === scopes["outlook-contacts"]
						? "Microsoft requires a new sign-in. Reconnect this address book."
						: "Microsoft requires a new sign-in. Reconnect this mailbox in Settings.",
			);
	} catch (e) {
		if (e instanceof MicrosoftProblem) throw e;
		if (signal.aborted) throw new MicrosoftProblem("Microsoft sign-in was stopped. Try again.");
		if (e instanceof Error && e.name === "TimeoutError")
			throw new MicrosoftProblem("Microsoft did not respond within 30 seconds. Try again.");
		throw new MicrosoftProblem(
			"Pi could not reach Microsoft or read its response. Check HTTPS access to login.microsoftonline.com and try again.",
		);
	}
	throw new MicrosoftProblem(
		"Microsoft refused the request. Check the app’s Web redirect URI and delegated permissions, then retry.",
	);
}
async function exchange(client: Client, fields: Record<string, string>, signal: AbortSignal, resource: Purpose) {
	const body = await request(`${endpoint}/token`, signal, {
		client_id: client.id,
		client_secret: client.secret,
		scope: scopes[resource],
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
		throw new MicrosoftProblem("Microsoft did not issue a valid access token.");
	const granted = text(body.scope).split(" ");
	if (resource === "outlook-contacts" || resource === "outlook-calendar") {
		const permission = resource === "outlook-contacts" ? "Contacts.ReadWrite" : "Calendars.ReadWrite";
		if (
			!granted.some(
				(s) => s.replace(/^https:\/\/graph\.microsoft\.com\//i, "").toLowerCase() === permission.toLowerCase(),
			)
		)
			throw new MicrosoftProblem(`Microsoft did not grant ${permission}. Check consent and reconnect.`);
	} else {
		const outlook = granted.map((s) => s.replace(/^https:\/\/outlook\.office(?:365)?\.com\//i, "").toLowerCase());
		if (!outlook.includes("imap.accessasuser.all"))
			throw new MicrosoftProblem("Microsoft did not grant IMAP access. Check consent and reconnect.");
		if (resource === "imap-smtp" && !outlook.includes("smtp.send"))
			throw new MicrosoftProblem("Microsoft did not grant SMTP.Send. Check consent and reconnect.");
	}
	return { access: { token, until: Date.now() + (lifetime - 120) * 1000 }, refresh, idToken: text(body.id_token) };
}

// Bind reconnects to an immutable tenant and user, never to a mutable display address.
async function identityOf(jwt: string, client: string, nonce: string, user: string | undefined, signal: AbortSignal) {
	const invalid = new MicrosoftProblem("Could not verify the Microsoft account. Sign in again.");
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
			(user !== undefined && !guid.test(oid)) ||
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
			user !== undefined &&
			![claims.preferred_username, claims.email].some(
				(address) => text(address).toLowerCase() === user.toLowerCase(),
			)
		)
			throw new MicrosoftProblem(
				"The Microsoft account does not match the sign-in address. Use its primary Microsoft sign-in address, not a display alias.",
			);
		return `${tid}:${oid}`;
	} catch (e) {
		throw e instanceof MicrosoftProblem ? e : invalid;
	}
}

export async function authorize(
	clientId: string,
	user: string | undefined,
	{ signal, catchRedirect, notify }: CredentialInteraction,
	resource: Purpose = "imap",
) {
	const state = random(),
		verifier = random(),
		nonce = random();
	const redirect = await catchRedirect?.({ accepts: { type: "any" }, signal, state });
	if (!redirect) throw new MicrosoftProblem("Open Pi at its registered localhost or HTTPS address to sign in.");
	const page = new URL(`${endpoint}/authorize`);
	page.search = new URLSearchParams({
		client_id: clientId,
		redirect_uri: redirect.uri,
		response_type: "code",
		response_mode: "query",
		scope: user ? scopes[resource] : "openid",
		state,
		nonce,
		...(user ? { login_hint: user } : {}),
		...(user && resource === "imap-smtp" ? { prompt: "consent" } : {}),
		code_challenge: createHash("sha256").update(verifier).digest("base64url"),
		code_challenge_method: "S256",
	}).toString();
	notify({ type: "auth_url", url: page.href });
	const back = new URL(await redirect.wait());
	const code = back.searchParams.get("code");
	if (
		back.origin + back.pathname !== redirect.uri ||
		back.searchParams.get("state") !== state ||
		back.searchParams.size !== new Set(back.searchParams.keys()).size
	)
		throw new MicrosoftProblem(
			"Microsoft returned to a different sign-in session. Start again in the same browser tab.",
		);
	const error = back.searchParams.get("error");
	if (error || !code) {
		const reason = appFailure({ error, error_description: back.searchParams.get("error_description") });
		if (reason) throw new MicrosoftProblem(reason);
		if (error === "invalid_request")
			throw new MicrosoftProblem(
				"Microsoft rejected the sign-in request. Check the Web redirect URI, including localhost versus 127.0.0.1, and supported account types.",
			);
		if (error === "access_denied")
			throw new MicrosoftProblem(
				"Microsoft access was declined or blocked. Check your organization’s consent policy. Nothing was changed.",
			);
		throw new MicrosoftProblem("Microsoft sign-in was refused or cancelled. No changes were made.");
	}
	return {
		nonce,
		fields: { grant_type: "authorization_code", code, code_verifier: verifier, redirect_uri: redirect.uri },
	};
}
export type Approval = Awaited<ReturnType<typeof authorize>>;
// A separate OpenID-only exchange verifies the candidate before any vault write.
// Never request offline or IMAP access for the person configuring the app.
export async function verifyApp(client: Client, approval: Approval, signal: AbortSignal) {
	const body = await request(`${endpoint}/token`, signal, {
		client_id: client.id,
		client_secret: client.secret,
		scope: "openid",
		...approval.fields,
	});
	await identityOf(text(body.id_token), client.id, approval.nonce, undefined, signal);
}
export async function grant(client: Client, user: string, interaction: CredentialInteraction, resource: Purpose) {
	const { signal } = interaction;
	const { nonce, fields } = await authorize(client.id, user, interaction, resource);
	const { access, refresh, idToken } = await exchange(client, fields, signal, resource);
	if (!refresh) throw new MicrosoftProblem("Microsoft did not grant offline access. Check consent and try again.");
	const identity = await identityOf(idToken, client.id, nonce, user, signal);
	return { identity, access, refresh };
}
export async function renew(client: Client, refresh: string, signal: AbortSignal, resource: Purpose) {
	const fields = { grant_type: "refresh_token", refresh_token: refresh };
	const next = await exchange(client, fields, signal, resource);
	return { access: next.access, refresh: next.refresh || refresh };
}
