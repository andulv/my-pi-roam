// Only the book owns this consent. Reuse app registrations, never a Drive account or a mailbox grant.
import {
	contribute,
	type FacetHost,
	invalid,
	type PiRoamPrincipal,
	type Self,
	type ThingId,
	uuidv7,
} from "@earendil-works/pi-roam/v1";
import { type AttemptId, flowOf } from "@earendil-works/pi-roam/v1/auth";
import type { ThingImplementArgs } from "@earendil-works/pi-roam/v1/server";
import { CredentialFlows, CredentialSignIns } from "@earendil-works/pi-roam/v1/server/auth";
import { Secrets, withSecret } from "@earendil-works/pi-roam/v1/server/secrets";
import {
	type Access,
	type Authorizer,
	type Context,
	type Binding as GoogleBinding,
	googleOAuth,
} from "catherder-google-auth/server";
import { microsoftOAuth, type Binding as OutlookBinding, type Result } from "catherder-microsoft-auth/server";
import { Book, type Cloud, draftThing } from "./contract.ts";
import { messages } from "./messages.ts";
import { BookError } from "./model.ts";
import { contactsPlugin } from "./plugin.ts";

export const flow = flowOf(Book);
const changed = "The account or sign-in settings changed. Sign in again.";
const different = "Use a new address book for a different account.";
type Link = { provider: "google"; binding: GoogleBinding } | { provider: "outlook"; binding: OutlookBinding };
// This is the complete durable record. `token` is a Pi Secrets reference, not an OAuth token.
export type Account = OAuthAccount | import("./dav.ts").DavAccount;
type OAuthAccount = Link & { email: string; identity: string; scopes: string[]; version: string; token: string };
export type CloudLogin = { account: OAuthAccount; access: string };
type Pin = Link & { revision: string; generation: string };
type Target = { pin: Pin; email: string; version: string };
type Signed = { target: Target; email: string; identity: string; scopes: string[]; refresh: string; access: Access };
type Start = { provider: Cloud; registration: string; email: string };

function unwrap<T>(result: Result<T>) {
	if (!result.ok) throw new BookError(result.message);
	return result.value;
}
export function providers(self: Pick<Self<PiRoamPrincipal>, "registry">) {
	const currentGoogle = googleOAuth(self);
	const currentOutlook = microsoftOAuth(self);
	function google() {
		const provider = currentGoogle();
		if (!provider) throw new BookError("Enable Google App Registrations to connect Google Contacts.");
		return provider;
	}
	function outlook() {
		const provider = currentOutlook();
		if (!provider) throw new BookError("Enable Microsoft App Registrations to connect Outlook.");
		return provider;
	}
	async function bind(by: Authorizer, input: Start, ctx: Context): Promise<Pin> {
		if (!input.registration) throw new BookError("Choose an app registration.");
		if (input.provider === "google") {
			const provider = google();
			const pin = unwrap(await provider.bind(by, input.registration as ThingId, "google-contacts", ctx));
			return { provider: "google", ...pin, generation: provider.generation };
		}
		if (!/^[^\s@"\\]+@[^\s@"\\]+$/.test(input.email)) throw new BookError("Enter your Microsoft sign-in address.");
		const provider = outlook();
		const pin = unwrap(await provider.bind(by, input.registration as ThingId, "outlook-contacts", ctx));
		return { provider: "outlook", ...pin, generation: provider.generation };
	}
	// Renewals use today's registration secret, but only for the same application and original authorizer.
	async function pin(link: Link, ctx: Context): Promise<Pin> {
		if (!link.binding?.registration) throw new BookError("Choose an app registration and sign in again.");
		if (link.provider === "google" && link.binding.purpose === "google-contacts") {
			const provider = google();
			const validated = unwrap(await provider.check(link.binding, ctx));
			if (currentGoogle() !== provider) throw new BookError(changed);
			return { provider: "google", ...validated, generation: provider.generation };
		}
		if (link.provider !== "outlook" || link.binding.purpose !== "outlook-contacts") throw new BookError(changed);
		const provider = outlook();
		const validated = unwrap(await provider.check(link.binding, ctx));
		if (currentOutlook() !== provider) throw new BookError(changed);
		return { provider: "outlook", ...validated, generation: provider.generation };
	}
	async function check(expected: Pin, ctx: Context) {
		const current = await pin(expected, ctx);
		if (current.revision !== expected.revision || current.generation !== expected.generation)
			throw new BookError(changed);
	}
	return { google, outlook, bind, pin, check };
}

export function serveAuth(host: FacetHost<PiRoamPrincipal>) {
	contribute(host, contactsPlugin.id("book-flow"), (self) => {
		const auth = providers(self);
		self.contribute(CredentialFlows, [
			{
				flow,
				methods: [
					{ method: "google", label: messages.message("google"), browser: true },
					{ method: "outlook", label: messages.message("outlook"), browser: true },
				],
				failures: "own",
				run: async (interaction, options, ctx): Promise<Signed> => {
					try {
						const target = options.target as Target;
						const { pin, email } = target;
						if (pin.provider !== options.method || pin.binding.by.consumer !== options.thing)
							throw new BookError(changed);
						await auth.check(pin, ctx);
						if (pin.provider === "google") {
							const [grant] = unwrap(
								await auth.google().signIn([{ ...pin, scopes: [] }], email, interaction, ctx),
							);
							if (!grant) throw new BookError(changed);
							return {
								target,
								email: grant.email,
								identity: grant.identity,
								scopes: grant.scopes,
								access: grant.access,
								refresh: grant.refresh,
							};
						}
						const grant = unwrap(await auth.outlook().signIn(pin, email, interaction, ctx));
						return { target, email, scopes: [], ...grant };
					} catch (error) {
						throw new BookError(
							error instanceof BookError ? error.message : "Sign-in could not finish. Try again.",
						);
					}
				},
			},
		]);
	});
}

export function connection(
	{
		self,
		thing,
		caller,
		workspace,
	}: Pick<ThingImplementArgs<typeof Book.contract>, "self" | "thing" | "caller" | "workspace">,
	auth = providers(self),
) {
	function by(): Authorizer {
		if (caller.kind !== "person") throw invalid("args", "Only a person can connect an address book.");
		return { consumer: thing, workspace, person: caller.person };
	}
	return {
		registrations: async ({ provider }: { provider: Cloud }, ctx: Context) => {
			const authorizer = by();
			try {
				const list =
					provider === "google"
						? unwrap(await auth.google().choices(authorizer, ctx)).filter((c) => !c.agentMarked)
						: unwrap(await auth.outlook().choices(authorizer, ctx));
				return { choices: list.map(({ id, name }) => ({ id, name })), error: "" };
			} catch (error) {
				return {
					choices: [],
					error:
						error instanceof BookError
							? error.message
							: `${provider === "google" ? "Google" : "Microsoft"} sign-in is unavailable.`,
				};
			}
		},
		start: async (old: Account | null, input: Start, ctx: Context): Promise<AttemptId> => {
			const authorizer = by();
			if (old && old.provider !== input.provider) throw invalid("args", different);
			let pin: Pin;
			try {
				pin = await auth.bind(authorizer, input, ctx);
			} catch (error) {
				throw invalid("args", error instanceof BookError ? error.message : "Sign-in is unavailable.");
			}
			const email = old?.email ?? (input.provider === "google" ? "" : input.email);
			const target = { key: input.provider, value: { pin, email, version: old?.version ?? "" } };
			const signIns = await ctx.get(CredentialSignIns, { person: authorizer.person });
			return signIns.start(
				{
					flow,
					method: input.provider,
					thing,
					target,
					...(ctx.admittedOrigin === undefined ? {} : { browserOrigin: ctx.admittedOrigin }),
				},
				ctx,
			);
		},
		finish: async (old: Account | null, attempt: AttemptId, ctx: Context, making?: Cloud): Promise<CloudLogin> => {
			if (old?.provider === "carddav") throw new BookError(different);
			const { person } = by();
			const targetThing = making ? draftThing(workspace) : thing;
			// A Make signs in against the workspace draft, then vaults only under the new book.
			const signIns = await ctx.get(CredentialSignIns, { person });
			const { credential } = await signIns.adopt({ attempt, flow, thing: targetThing }, ctx);
			const { target, email, identity, scopes, refresh, access } = credential as Signed;
			const { pin, version } = target;
			const owner = pin.binding.by;
			if (
				owner.person !== person ||
				owner.consumer !== targetThing ||
				(making && making !== pin.provider) ||
				owner.workspace !== workspace ||
				version !== (old?.version ?? "")
			)
				throw new BookError(changed);
			if (old && (old.provider !== pin.provider || old.identity !== identity)) throw new BookError(different);
			if (!email || email.length > 320) throw new BookError("The provider returned an invalid email address.");
			const check = async () => {
				await auth.check(pin, ctx);
				if (access.until <= Date.now()) throw new BookError("Sign-in expired. Try again.");
			};
			await check();
			const { revision: _revision, generation: _generation, ...link } = pin;
			if (making) link.binding = { ...link.binding, by: { ...owner, consumer: thing } };
			const fields = { ...link, email, identity, scopes, version: uuidv7() };
			const secrets = await ctx.get(Secrets, {});
			const value = Buffer.from(JSON.stringify(refresh));
			try {
				const token = await secrets.put({ thing, value }, ctx);
				try {
					await check();
				} catch (e) {
					await secrets.remove({ thing, token }, ctx);
					throw e;
				}
				return { account: { ...fields, token }, access: access.token };
			} finally {
				value.fill(0);
			}
		},
		// The caller holds the book lock. Persist a rotation even if an intervening app change invalidates access.
		access: async (account: OAuthAccount, ctx: Context): Promise<string> => {
			if (account.binding?.by?.consumer !== thing) throw new BookError(changed);
			const pin = await auth.pin(account, ctx);
			const secrets = await ctx.get(Secrets, {});
			const ref = { thing, token: account.token };
			return withSecret(
				secrets,
				ref,
				async (bytes) => {
					const refresh: string = JSON.parse(new TextDecoder().decode(bytes));
					const next =
						pin.provider === "google"
							? unwrap(await auth.google().renew({ ...pin, scopes: account.scopes }, refresh, ctx))
							: unwrap(await auth.outlook().renew(pin, refresh, ctx));
					if (next.refresh && next.refresh !== refresh) {
						const value = Buffer.from(JSON.stringify(next.refresh));
						try {
							await secrets.replace({ ...ref, value }, ctx);
						} finally {
							value.fill(0);
						}
					}
					await auth.check(pin, ctx);
					if (!next.access || next.access.until <= Date.now()) throw new BookError(changed);
					return next.access.token;
				},
				ctx,
			);
		},
	};
}
