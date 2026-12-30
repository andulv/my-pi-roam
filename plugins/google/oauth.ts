// Signing in at Google: its own OAuth client, a lasting (offline) grant, and the browser's way back to Pi.
import { createHash, randomBytes } from "node:crypto";
import type { CredentialInteraction } from "@earendil-works/pi-roam/v1/server/auth";
import { isRecord, type Json, text } from "./json.ts";
import { accessIn } from "./services.ts";

const TOKEN_URL = "https://oauth2.googleapis.com/token";
/** Nothing listens there: where the browser can't come back to Pi, the person pastes the address it ended on. */
const PASTED_RETURN = "http://127.0.0.1:47111/callback";

/** `web`: Google returns only to the addresses registered for it. Otherwise a desktop client, returning to this machine. */
export type Client = {
	readonly id: string;
	readonly secret: string;
	readonly web: boolean;
	/** The addresses registered for a web client, as far as its file named them. */
	readonly redirects: readonly string[];
};
export type Grant = {
	readonly refresh: string;
	readonly email: string;
	readonly scopes: string[];
	readonly client: string;
};
export type Access = { readonly token: string; readonly until: number };

/** Shown to the person as it is. */
export class GoogleProblem extends Error {}
/** Google no longer accepts the grant: only signing in again helps. */
export class GrantGone extends GoogleProblem {}

/** Reads the file Google Cloud offers for an OAuth client ("Download JSON"). */
export function readClient(file: string): Client {
	let given: unknown;
	try {
		given = JSON.parse(file);
	} catch {
		given = undefined;
	}
	const web = isRecord(given) && isRecord(given.web);
	const client = isRecord(given) ? (web ? given.web : given.installed) : undefined;
	const id = isRecord(client) ? text(client.client_id) : "";
	const secret = isRecord(client) ? text(client.client_secret) : "";
	if (!id.endsWith(".apps.googleusercontent.com") || !secret)
		throw new GoogleProblem("This isn't the JSON file of a Google OAuth client. Its name starts with client_secret.");
	const redirects = isRecord(client) && Array.isArray(client.redirect_uris) ? client.redirect_uris.map(text) : [];
	return { id, secret, web, redirects };
}

type Kept = Pick<Client, "secret" | "redirects">;
/** What the vault keeps of a client. */
export const keptClient = ({ redirects, secret }: Client): string => JSON.stringify({ secret, redirects });
/** Reads it back. The first version kept the secret alone. */
export function readKept(kept: string): Kept {
	const value: Kept | string = JSON.parse(kept);
	return typeof value === "string" ? { secret: value, redirects: [] } : value;
}

const isLoopback = (address: string) => /^http:\/\/(localhost|127\.0\.0\.1)[:/]/.test(address);

const random = () => randomBytes(32).toString("base64url");

async function token(form: Record<string, string>, signal?: AbortSignal): Promise<Json> {
	const limit = AbortSignal.timeout(30_000);
	const response = await fetch(TOKEN_URL, {
		method: "POST",
		body: new URLSearchParams(form),
		redirect: "error",
		signal: signal ? AbortSignal.any([signal, limit]) : limit,
	});
	const body: unknown = await response.json().catch(() => undefined);
	const answer = isRecord(body) ? body : {};
	if (response.ok) return answer;
	// Only the error's code: Google's description may repeat what was sent.
	if (["invalid_grant", "invalid_client", "unauthorized_client"].includes(text(answer.error)))
		throw new GrantGone(`Google no longer accepts this sign-in (${text(answer.error)}). Connect the account again.`);
	throw new GoogleProblem(`Google didn't answer the sign-in (status ${response.status}). Try again.`);
}

const accessOf = (body: Json): Access => ({
	token: text(body.access_token),
	// A minute early, so that a token never runs out on its way.
	until: Date.now() + (Number(body.expires_in) || 3600) * 1000 - 60_000,
});

export async function renew(client: Client, refresh: string): Promise<Access> {
	return accessOf(
		await token({
			grant_type: "refresh_token",
			client_id: client.id,
			client_secret: client.secret,
			refresh_token: refresh,
		}),
	);
}

/** Takes the grant back at Google. Pi forgets it either way. */
export async function revoke(refresh: string): Promise<void> {
	await fetch("https://oauth2.googleapis.com/revoke", {
		method: "POST",
		body: new URLSearchParams({ token: refresh }),
		redirect: "error",
		signal: AbortSignal.timeout(10_000),
	});
}

/** The address in an ID token. It came from Google itself over TLS, so its signature needs no check. */
function emailIn(idToken: string): string {
	try {
		const claims: unknown = JSON.parse(Buffer.from(idToken.split(".")[1] ?? "", "base64url").toString());
		return isRecord(claims) ? text(claims.email) : "";
	} catch {
		return "";
	}
}

export async function signIn(
	client: Client,
	{ scopes, email }: { readonly scopes: readonly string[]; readonly email: string },
	{ catchRedirect, notify, prompt, signal }: CredentialInteraction,
): Promise<Grant> {
	const state = random();
	const verifier = random();
	const over = new AbortController();
	const until = AbortSignal.any([signal, over.signal]);
	try {
		const own = await catchRedirect?.({
			accepts: client.web ? { type: "any" } : { type: "loopback" },
			state,
			signal: until,
		});
		// A web client that doesn't know Pi's address, such as one taken over from another app: Google returns to a
		// localhost address of that app instead, where nothing answers, and the person pastes it.
		const local = client.web ? client.redirects.find(isLoopback) : PASTED_RETURN;
		const caught = own && client.web && local && !client.redirects.includes(own.uri) ? undefined : own;
		const redirect = caught?.uri ?? local;
		if (!redirect)
			throw new GoogleProblem(
				"Google returns only to addresses registered for this client, and none of them leads here. Open Pi at its public https address, or register a localhost address such as http://localhost:5274/signin-google and enter the client again.",
			);
		const page = new URL("https://accounts.google.com/o/oauth2/v2/auth");
		page.search = new URLSearchParams({
			client_id: client.id,
			redirect_uri: redirect,
			response_type: "code",
			scope: scopes.join(" "),
			// Both are needed for a grant that outlasts an hour, also when somebody connects again.
			access_type: "offline",
			prompt: "consent",
			state,
			code_challenge: createHash("sha256").update(verifier).digest("base64url"),
			code_challenge_method: "S256",
			...(email ? { login_hint: email } : {}),
		}).toString();
		notify({ type: "auth_url", url: page.href });
		const pasted = prompt({
			type: "manual_code",
			message: "If the page can't be opened after signing in, paste its address here.",
			placeholder: redirect,
			signal: until,
		});
		pasted.catch(() => undefined);
		const back = URL.parse((await (caught ? Promise.race([caught.wait(), pasted]) : pasted)).trim());
		if (back?.searchParams.get("state") !== state)
			throw new GoogleProblem(
				"That address isn't from this sign-in. Paste the whole address your browser ended on.",
			);
		const code = back.searchParams.get("code");
		if (!code) throw new GoogleProblem("Google didn't give access. Nothing was changed.");
		notify({ type: "progress", message: "Finishing signing in…" });
		const body = await token(
			{
				grant_type: "authorization_code",
				client_id: client.id,
				client_secret: client.secret,
				code,
				redirect_uri: redirect,
				code_verifier: verifier,
			},
			signal,
		);
		const grant = {
			refresh: text(body.refresh_token),
			email: emailIn(text(body.id_token)),
			scopes: text(body.scope).split(" "),
			client: client.id,
		};
		if (!grant.refresh || !grant.email) throw new GoogleProblem("Google didn't finish the sign-in. Try again.");
		if (accessIn(grant.scopes).length === 0)
			throw new GoogleProblem("No access was ticked on Google's page. Try again and leave the boxes ticked.");
		return grant;
	} finally {
		over.abort();
	}
}
