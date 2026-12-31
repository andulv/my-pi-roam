// Only the Mailbox owns this consent. Never resolve a Drive account, grant or AI-marked client here.
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { type ThingId, uuidv7 } from "@earendil-works/pi-roam/v1";
import type { CredentialInteraction } from "@earendil-works/pi-roam/v1/server/auth";
import { Secrets, withSecret } from "@earendil-works/pi-roam/v1/server/secrets";
import type { Access, Authorizer, Backend, Context, Grant, Pin, Result } from "catherder-google-auth/server";
import { MailError } from "./process.ts";
import { type Account, checkLogin, GMAIL, syncConfig } from "./sync.ts";

export class Reconnect extends MailError {}
const changed = "Google sign-in settings changed. Please try again.";
type Provider = () => Backend | undefined;
export type Cached = Access & { generation: string; revision: string; version: string };
export type Target = Pin & { generation: string; version: string; email: string; minutes: number };
export type Signed = { grant: Grant; version: string; generation: string; minutes: number };
function providerFor(current: Provider) {
	const provider = current();
	if (!provider)
		throw new MailError("Google sign-in is unavailable. Ask your site admin to enable Google App Registrations.");
	return provider;
}
function unwrap<T>(result: Result<T>) {
	if (!result.ok) throw new MailError(result.message);
	return result.value;
}
export async function choices(by: Authorizer, current: Provider, ctx: Context) {
	const provider = current();
	if (!provider) return { available: false, choices: [], error: "" };
	const list = unwrap(await provider.choices(by, ctx));
	return {
		available: true,
		choices: list.filter((c) => !c.agentMarked).map(({ id, name, clientId, web }) => ({ id, name, clientId, web })),
		error: "",
	};
}
export async function targetFor(
	by: Authorizer,
	current: Provider,
	old: Account | null,
	registration: string,
	minutes: number,
	ctx: Context,
): Promise<Target> {
	if (old && !old.google) throw new MailError("Use a new Mailbox for another account or sign-in method.");
	if (!registration) throw new MailError("Choose a Google app registration.");
	const provider = providerFor(current);
	const pin = unwrap(await provider.bind(by, registration as ThingId, "gmail-imap", ctx));
	return {
		...pin,
		generation: provider.generation,
		version: old?.google?.version ?? "",
		email: old?.user ?? "",
		minutes,
	};
}
export async function signIn(
	thing: ThingId,
	current: Provider,
	target: Target,
	interaction: CredentialInteraction,
	ctx: Context,
): Promise<Signed> {
	const provider = providerFor(current);
	const { binding, revision, email, version, generation, minutes } = target;
	if (generation !== provider.generation || binding.by.consumer !== thing || binding.purpose !== "gmail-imap")
		throw new MailError(changed);
	const [grant] = unwrap(await provider.signIn([{ binding, revision, scopes: [] }], email, interaction, ctx));
	if (!grant || current() !== provider) throw new MailError(changed);
	return { grant, generation, version, minutes };
}
async function validate(current: Provider, provider: Backend, { binding, revision }: Pin, ctx: Context) {
	if (unwrap(await provider.check(binding, ctx)).revision !== revision || current() !== provider)
		throw new MailError(changed);
}
// Called under the same exclusion as scheduled and manual sync. Test the candidate against IMAP
// before selecting it; recheck the pin after IMAP and after the vault write, not just at consent.
export async function candidate(
	by: Authorizer,
	current: Provider,
	old: Account | null,
	root: string,
	signed: Signed,
	ctx: Context,
) {
	const provider = providerFor(current);
	const { grant, generation, version, minutes } = signed;
	const { binding, revision, email, identity, scopes, access } = grant;
	if (
		generation !== provider.generation ||
		binding.by.consumer !== by.consumer ||
		binding.by.person !== by.person ||
		binding.by.workspace !== by.workspace ||
		binding.purpose !== "gmail-imap" ||
		(old && !old.google) ||
		version !== (old?.google?.version ?? "")
	)
		throw new MailError(changed);
	if (old && old.google?.identity !== identity)
		throw new MailError("This mailbox belongs to a different account. Use a new Mailbox.");
	if (email.length > 320) throw new MailError("Google returned an invalid email address.");
	const google = { binding, identity, scopes, version: uuidv7() };
	const fields = { host: GMAIL, port: 993, user: email, email, minutes, google };
	const check = () => validate(current, provider, { binding, revision }, ctx);
	await check();
	if (access.until <= Date.now()) throw new MailError("Google sign-in expired. Sign in again.");
	await writeFile(join(root, ".mbsyncrc"), syncConfig(fields), { mode: 0o600 });
	const bytes = Buffer.from(access.token);
	try {
		await checkLogin(root, fields, bytes, ctx.abortSignal);
	} finally {
		bytes.fill(0);
	}
	await check();
	const cached: Cached = { ...access, version: google.version, generation, revision };
	return { value: grant.refresh, metadata: { fields, access: cached, check } };
}
// Every sync (including a cache hit) checks the connecting person's permission on both things.
// The caller holds a per-Mailbox job lock until the IMAP process and indexing have finished.
export async function forSync(
	thing: ThingId,
	account: Account,
	current: Provider,
	cached: Cached | undefined,
	ctx: Context,
): Promise<Cached> {
	const provider = providerFor(current);
	const google = account.google;
	if (!google || google.binding.by.consumer !== thing || google.binding.purpose !== "gmail-imap")
		throw new MailError(changed);
	const { binding, scopes, version } = google;
	const pin = unwrap(await provider.check(binding, ctx));
	const { revision } = pin,
		{ generation } = provider;
	if (provider !== current()) throw new MailError(changed);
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
			const result = await provider.renew({ ...pin, scopes }, refresh, ctx);
			if (!result.ok && result.code === "reauth")
				throw new Reconnect(
					"Google no longer accepts this sign-in. Reconnect Gmail in Settings. Automatic sync is paused.",
				);
			const next = unwrap(result);
			// The previous refresh token may already have been invalidated, even if a concurrent
			// secret rotation means we must discard the new access token.
			if (next.refresh && next.refresh !== refresh) {
				const value = Buffer.from(JSON.stringify(next.refresh));
				try {
					await secrets.replace({ ...ref, value }, ctx);
				} finally {
					value.fill(0);
				}
			}
			if (!next.access) throw new MailError(changed);
			await validate(current, provider, pin, ctx);
			return { ...next.access, version, generation, revision };
		},
		ctx,
	);
}
