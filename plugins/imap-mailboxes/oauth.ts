// Mail owns the grant. App registrations supply a client, not another consumer's access.
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { type ThingId, uuidv7 } from "@earendil-works/pi-roam/v1";
import type { CredentialInteraction } from "@earendil-works/pi-roam/v1/server/auth";
import { Secrets, withSecret } from "@earendil-works/pi-roam/v1/server/secrets";
import {
	type Access,
	type Authorizer,
	type Context,
	type Pin as GooglePin,
	googleOAuth,
} from "catherder-google-auth/server";
import { type Pin as MicrosoftPin, microsoftOAuth, type Result } from "catherder-microsoft-auth/server";
import type { SignInMethod, StartSignIn } from "./contract.ts";
import { MailError } from "./process.ts";
import { type Account, checkLogin, GMAIL, syncConfig } from "./sync.ts";

export class Reconnect extends MailError {}
const changed = "Sign-in settings changed. Reconnect this mailbox in Settings.";
const reconnect = "Sending is enabled. Reconnect with Microsoft SMTP.Send consent.";
const different = "This mailbox belongs to a different account. Use a new Mailbox.";
export function providers(self: Parameters<typeof googleOAuth>[0]) {
	return { google: googleOAuth(self), microsoft: microsoftOAuth(self) };
}
type Providers = ReturnType<typeof providers>;
type PinVersion = { generation: string; revision: string };
export type Cached = Access & PinVersion & { version: string };
type Fields = Omit<Account, "token">;
export type Target = { generation: string; version: string; minutes: number; user: string } & (
	| { method: "google"; pin: GooglePin }
	| { method: "microsoft"; pin: MicrosoftPin; email: string }
);
export type Signed = PinVersion & { version: string; fields: Fields; access: Access; refresh: string };
function required<T>(provider: T | undefined, name: string) {
	if (!provider)
		throw new MailError(`${name} sign-in is unavailable. Ask your site admin to enable ${name} App Registrations.`);
	return provider;
}
function unwrap<T>(result: Result<T>) {
	if (!result.ok) throw new MailError(result.message);
	return result.value;
}
export async function choices(by: Authorizer, apps: Providers, method: SignInMethod, ctx: Context) {
	if (method === "microsoft") {
		const list = unwrap(await required(apps.microsoft(), "Microsoft").choices(by, ctx));
		return list.map((c) => ({ ...c, web: true }));
	}
	const list = unwrap(await required(apps.google(), "Google").choices(by, ctx));
	return list.filter((c) => !c.agentMarked).map(({ id, name, clientId, web }) => ({ id, name, clientId, web }));
}
export async function targetFor(
	by: Authorizer,
	apps: Providers,
	old: Account | null,
	{ method, registration, user, email, minutes, smtp }: StartSignIn,
	ctx: Context,
): Promise<Target> {
	if (!registration) throw new MailError("Choose an app registration.");
	if (old && !old[method]) throw new MailError(different);
	const version = old?.[method]?.version ?? "";
	if (method === "google") {
		if (smtp) throw new MailError("SMTP.Send consent is for Microsoft mailboxes only.");
		const provider = required(apps.google(), "Google");
		const pin = unwrap(await provider.bind(by, registration, "gmail-imap", ctx));
		return { method, pin, generation: provider.generation, version, user: old?.user ?? "", minutes };
	}
	if (!/^[^\s@"\\]+@[^\s@"\\]+$/.test(user) || (email && !/^[^\s@]+@[^\s@]+$/.test(email)))
		throw new MailError("Enter your Microsoft email address.");
	if (old && old.user !== user) throw new MailError(different);
	if (old?.sending && !smtp) throw new MailError(reconnect);
	if (smtp && !old) throw new MailError("Connect this mailbox before authorizing sending.");
	const provider = required(apps.microsoft(), "Microsoft");
	const pin = unwrap(await provider.bind(by, registration, smtp ? "imap-smtp" : "imap", ctx));
	return { method, pin, generation: provider.generation, version, minutes, user, email: email ?? "" };
}
export async function signIn(
	thing: ThingId,
	apps: Providers,
	target: Target,
	interaction: CredentialInteraction,
	ctx: Context,
): Promise<Signed> {
	const { generation, version, minutes, user } = target;
	const { binding, revision } = target.pin;
	if (binding.by.consumer !== thing) throw new MailError(changed);
	if (target.method === "google") {
		const provider = required(apps.google(), "Google");
		if (provider.generation !== generation || binding.purpose !== "gmail-imap") throw new MailError(changed);
		const [grant] = unwrap(await provider.signIn([{ ...target.pin, scopes: [] }], user, interaction, ctx));
		if (
			!grant ||
			grant.revision !== revision ||
			grant.binding.registration !== binding.registration ||
			apps.google() !== provider
		)
			throw new MailError(changed);
		const { email, identity, scopes, access, refresh } = grant;
		if (email.length > 320) throw new MailError("Google returned an invalid email address.");
		const google = { binding: grant.binding, identity, scopes, version: uuidv7() };
		const fields = { host: GMAIL, port: 993, user: email, email, minutes, google };
		return { fields, generation, revision, version, access, refresh };
	}
	const provider = required(apps.microsoft(), "Microsoft");
	if (provider.generation !== generation || (binding.purpose !== "imap" && binding.purpose !== "imap-smtp"))
		throw new MailError(changed);
	const { identity, access, refresh } = unwrap(await provider.signIn(target.pin, user, interaction, ctx));
	if (apps.microsoft() !== provider) throw new MailError(changed);
	const microsoft = { binding: target.pin.binding, identity, version: uuidv7() };
	const fields = { host: "outlook.office365.com", port: 993, user, email: target.email, minutes, microsoft };
	return { fields, generation, revision, version, access, refresh };
}

// A cache hit still requires the original person's permission on both Things. An old account
// without a registration must be reconnected by a person, never rebound to the first available app.
async function checked(thing: ThingId, fields: Fields, apps: Providers, ctx: Context) {
	const { google, microsoft } = fields;
	const binding = (google ?? microsoft)?.binding;
	if (!binding?.registration || binding.by?.consumer !== thing) throw new MailError(changed);
	if (google) {
		if (google.binding.purpose !== "gmail-imap") throw new MailError(changed);
		const provider = required(apps.google(), "Google");
		const pin = unwrap(await provider.check(google.binding, ctx));
		if (apps.google() !== provider) throw new MailError(changed);
		return {
			generation: provider.generation,
			revision: pin.revision,
			version: google.version,
			renew: async (refresh: string) => {
				const result = await provider.renew({ ...pin, scopes: google.scopes }, refresh, ctx);
				if (!result.ok && result.code === "reauth")
					throw new Reconnect(
						"Google no longer accepts this sign-in. Reconnect Gmail in Settings. Automatic sync is paused.",
					);
				return unwrap(result);
			},
		};
	}
	if (!microsoft || (binding.purpose !== "imap" && binding.purpose !== "imap-smtp")) throw new MailError(changed);
	const provider = required(apps.microsoft(), "Microsoft");
	const pin = unwrap(await provider.check(microsoft.binding, ctx));
	if (apps.microsoft() !== provider) throw new MailError(changed);
	return {
		generation: provider.generation,
		revision: pin.revision,
		version: microsoft.version,
		renew: async (refresh: string) => unwrap(await provider.renew(pin, refresh, ctx)),
	};
}
async function validate(thing: ThingId, fields: Fields, apps: Providers, expected: PinVersion, ctx: Context) {
	const { generation, revision } = await checked(thing, fields, apps, ctx);
	if (generation !== expected.generation || revision !== expected.revision) throw new MailError(changed);
}
// Under the mailbox job lock, verify IMAP before replacing a working grant. Recheck the
// registration after login and once more after the vault write.
export async function candidate(
	by: Authorizer,
	apps: Providers,
	old: Account | null,
	root: string,
	signed: Signed,
	ctx: Context,
) {
	const { fields, access, generation, revision } = signed;
	const next = fields.google ?? fields.microsoft;
	const previous = fields.google ? old?.google : old?.microsoft;
	const owner = next?.binding.by;
	if (
		!next ||
		owner?.consumer !== by.consumer ||
		owner.person !== by.person ||
		owner.workspace !== by.workspace ||
		signed.version !== (previous?.version ?? "")
	)
		throw new MailError(changed);
	if (old && (previous?.identity !== next.identity || (fields.microsoft && old.user !== fields.user)))
		throw new MailError(different);
	// Sending may have been enabled while an IMAP-only sign-in was pending.
	if (old?.sending && fields.microsoft && fields.microsoft.binding.purpose !== "imap-smtp")
		throw new MailError(reconnect);
	const check = () => validate(by.consumer, fields, apps, signed, ctx);
	await check();
	if (access.until <= Date.now()) throw new MailError("Sign-in expired. Sign in again.");
	await writeFile(join(root, ".mbsyncrc"), syncConfig(fields), { mode: 0o600 });
	const bytes = Buffer.from(access.token);
	try {
		await checkLogin(root, fields, bytes, ctx.abortSignal);
	} finally {
		bytes.fill(0);
	}
	await check();
	const cached: Cached = { ...access, version: next.version, generation, revision };
	return { value: signed.refresh, metadata: { fields, access: cached, check } };
}
export async function forSync(
	thing: ThingId,
	account: Account,
	apps: Providers,
	cached: Cached | undefined,
	ctx: Context,
): Promise<Cached> {
	const grant = await checked(thing, account, apps, ctx);
	const { generation, revision, version } = grant;
	if (
		cached &&
		cached.version === version &&
		cached.generation === generation &&
		cached.revision === revision &&
		cached.until > Date.now()
	)
		return cached;
	const secrets = await ctx.get(Secrets, {});
	const ref = { thing, token: account.token };
	return withSecret(
		secrets,
		ref,
		async (bytes) => {
			const refresh: string = JSON.parse(new TextDecoder().decode(bytes));
			const next = await grant.renew(refresh);
			// Persist the rotated token first. Even when a concurrent app change invalidates
			// this access token, the provider may already have retired the old refresh token.
			if (next.refresh && next.refresh !== refresh) {
				const value = Buffer.from(JSON.stringify(next.refresh));
				try {
					await secrets.replace({ ...ref, value }, ctx);
				} finally {
					value.fill(0);
				}
			}
			await validate(thing, account, apps, grant, ctx);
			if (!next.access || next.access.until <= Date.now()) throw new MailError(changed);
			return { ...next.access, version, generation, revision };
		},
		ctx,
	);
}
