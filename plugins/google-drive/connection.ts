// Drive owns the grant. The optional server backend owns the app secret and every Google authorization round.
import {
	arr,
	bool,
	contribute,
	type FacetHost,
	invalid,
	nul,
	obj,
	oneOf,
	type PiRoamPrincipal,
	type Static,
	str,
	ThingId,
	union,
	uuidv7,
} from "@earendil-works/pi-roam/v1";
import { type AttemptId, flowOf } from "@earendil-works/pi-roam/v1/auth";
import type { ThingImplementArgs } from "@earendil-works/pi-roam/v1/server";
import { CredentialFlows, CredentialSignIns, saveSignInCredential } from "@earendil-works/pi-roam/v1/server/auth";
import { Secrets, withSecret } from "@earendil-works/pi-roam/v1/server/secrets";
import {
	type Access,
	Authorizer,
	type Backend,
	type Context,
	type Grant,
	googleOAuth,
	type Pin,
	type Request,
	type Result,
} from "catherder-google-auth/server";
import { type AccountId, AccountKind, type Registrations, type Use } from "./contract.ts";
import { messages } from "./messages.ts";
import { googlePlugin } from "./plugin.ts";
import { accessIn, type Service, type Access as ServiceAccess, scopesFor } from "./services.ts";

const FLOW = flowOf(AccountKind);
const USES = ["view", "agents"] as const;
const PURPOSE = { view: "drive-view", agents: "drive-agents" } as const;
// Keep the version 3 schema fixed even as Google App Registrations adds purposes for other plugins.
const Binding = obj({
	by: Authorizer,
	registration: ThingId,
	purpose: oneOf("drive-view", "drive-agents", "gmail-imap"),
	client: str(),
	web: bool(),
});
const Kept = union([nul(), obj({ binding: Binding, scopes: arr(str()), status: oneOf("connected", "expired") })]);
// One pointer selects both refresh tokens together. A failed second round can never replace just the first grant.
const State = obj({ revision: str(), token: str(), email: str(), identity: str(), agents: Kept, view: Kept });
type State = Static<typeof State>;
const empty: State = { revision: "", token: "", email: "", identity: "", agents: null, view: null };
// Version 2 could be loaded with the old bundled Binding before the local dependency was refreshed.
export const Connection = googlePlugin.thingValue(AccountKind, "connection", { version: 3, schema: State, empty });
type Target = { revision: string; generation: string; email: string; requests: Request[] };
type Signed = { revision: string; generation: string; grants: Grant[] };
type Refresh = Partial<Record<Use, string>>;
type Cached = { generation: string; revision: string; access: Access };
export class SignInProblem extends Error {}
const missing = "Google App Registrations is unavailable. Enable the plugin to use this account.";
const changed = "The account or registration changed. Start sign-in again.";
function requireBackend(provider: Backend | undefined) {
	if (!provider) throw new SignInProblem(missing);
	return provider;
}
function value<T>(answer: Result<T>) {
	if (!answer.ok) throw new SignInProblem(answer.message);
	return answer.value;
}
function forPage(error: unknown): never {
	if (error instanceof SignInProblem) throw invalid("args", error.message);
	throw error;
}

type Held = ThingImplementArgs<typeof AccountKind.contract, AccountId>;
export function connections(host: FacetHost<PiRoamPrincipal>) {
	contribute(host, googlePlugin.id("sign-in"), (self) => {
		const current = googleOAuth(self);
		self.contribute(CredentialFlows, [
			{
				flow: FLOW,
				methods: [{ method: "oauth", label: messages.message("signInGoogle"), browser: true }],
				failures: "own",
				run: async (interaction, { target, thing, method }, ctx) => {
					const provider = requireBackend(current());
					if (!target || !thing || method !== "oauth")
						throw new SignInProblem("Start from a Google account in Pi.");
					const { generation, revision, email, requests } = target as Target;
					if (provider.generation !== generation || requests.some(({ binding }) => binding.by.consumer !== thing))
						throw new SignInProblem(changed);
					const grants = value(await provider.signIn(requests, email, interaction, ctx));
					return { revision, generation, grants };
				},
			},
		]);
	});
	// Shared by every holder of a thing (pages, workers and background calls), never by Google identity or client ID.
	const tokens = new Map<ThingId, Partial<Record<Use, Cached>>>();
	const tails = new Map<ThingId, Promise<void>>();
	async function serial<T>(thing: ThingId, ctx: Context, task: () => Promise<T>): Promise<T> {
		const previous = tails.get(thing);
		const { promise, resolve } = Promise.withResolvers<void>();
		tails.set(thing, promise);
		try {
			await previous;
			ctx.abortSignal?.throwIfAborted();
			return await task();
		} finally {
			resolve();
			if (tails.get(thing) === promise) tails.delete(thing);
		}
	}
	return {
		deleted: (id: ThingId) => {
			tokens.delete(id);
		},
		at: ({ self, thing, caller, workspace }: Held) => {
			const stored = Connection.at(self, thing);
			const now = () => stored.value.value;
			const current = googleOAuth(self);
			const authorizer = (): Authorizer => {
				if (caller.kind !== "person") throw invalid("args", "Only a person can sign in to Google.");
				return { consumer: thing, workspace, person: caller.person };
			};
			const read = async (ctx: Context): Promise<Refresh> => {
				const { token } = now();
				return token
					? withSecret(
							await ctx.get(Secrets, {}),
							{ thing, token },
							(bytes) => JSON.parse(new TextDecoder().decode(bytes)),
							ctx,
						)
					: {};
			};
			// Adopt only on the revision that started the operation, even across concurrent disconnects or a plugin reload.
			async function replace(before: State, next: State, ctx: Context) {
				const secrets = await ctx.get(Secrets, {});
				await stored.update((active) => {
					if (active.revision !== before.revision || active.token !== before.token) throw invalid("args", changed);
					return next;
				}, ctx);
				tokens.delete(thing);
				// The queue excludes concurrent writes. Also retire any candidate left by an interrupted adoption.
				await secrets.keepOnly({ thing, tokens: next.token ? [next.token] : [] }, ctx);
			}
			async function access(service: Service | "view", ctx: Context, refused = "") {
				const use = service === "view" ? "view" : "agents";
				return serial(thing, ctx, async () => {
					const state = now();
					const kept = state[use];
					if (!kept || kept.status !== "connected")
						throw new SignInProblem("This Google account isn't connected.");
					// Hiding a service from the worker catalog isn't permission enforcement. Check even direct calls.
					if (service !== "view" && !accessIn(kept.scopes).includes(service))
						throw new SignInProblem("This account hasn't granted agents access to that service.");
					if (kept.binding.by.consumer !== thing || kept.binding.purpose !== PURPOSE[use])
						throw new SignInProblem(changed);
					const provider = requireBackend(current());
					const generation = provider.generation;
					const pin = value(await provider.check(kept.binding, ctx));
					const cache = tokens.get(thing) ?? {};
					const cached = cache[use];
					if (
						cached?.generation === generation &&
						cached.revision === pin.revision &&
						cached.access.until > Date.now() &&
						cached.access.token !== refused &&
						current() === provider
					)
						return cached.access.token;
					delete cache[use];
					const refresh = await read(ctx);
					const original = refresh[use];
					if (!original || current() !== provider) throw new SignInProblem(changed);
					const result = await provider.renew({ ...pin, scopes: kept.scopes }, original, ctx);
					if (!result.ok) {
						if (result.code === "reauth")
							await stored.update((active) => {
								if (active.token === state.token && active[use]) active[use].status = "expired";
								return active;
							}, ctx);
						throw new SignInProblem(result.message);
					}
					const { access, refresh: replacement } = result.value;
					if (replacement && replacement !== original) {
						refresh[use] = replacement;
						const bytes = new TextEncoder().encode(JSON.stringify(refresh));
						try {
							const token = await (await ctx.get(Secrets, {})).put({ thing, value: bytes }, ctx);
							await replace(state, { ...state, token }, ctx);
						} finally {
							bytes.fill(0);
						}
					}
					if (
						!access ||
						(replacement && value(await provider.check(kept.binding, ctx)).revision !== pin.revision) ||
						current() !== provider
					)
						throw new SignInProblem("The Google registration changed during renewal. Try again.");
					cache[use] = { generation, revision: pin.revision, access };
					tokens.set(thing, cache);
					return access.token;
				});
			}
			async function registrations(_: object, ctx: Context): Promise<Registrations> {
				const provider = current();
				const result: Registrations = { available: !!provider, choices: [], agents: "", view: "", problem: "" };
				if (!provider) return { ...result, problem: missing };
				const answer = await provider.choices(authorizer(), ctx);
				if (!answer.ok) return { ...result, problem: answer.message };
				result.choices = answer.value;
				for (const use of USES) {
					const kept = now()[use];
					if (!kept) continue;
					if (answer.value.some((c) => c.id === kept.binding.registration))
						result[use] = kept.binding.registration;
					const check = await provider.check(kept.binding, ctx);
					if (!check.ok) result.problem = check.message;
				}
				return result;
			}
			async function startSignIn(
				input: { method: string; access: ServiceAccess[]; agents: string; view: string },
				ctx: Context,
			) {
				const by = authorizer();
				const provider = requireBackend(current());
				const state = now();
				const requests: Request[] = [];
				for (const use of USES) {
					const id = input[use];
					if (!id) continue;
					const pin = value(await provider.bind(by, id as ThingId, PURPOSE[use], ctx));
					if (use === "agents" && !input.access.length) throw new SignInProblem("Choose the access for agents.");
					const scopes =
						use === "agents"
							? scopesFor([...new Set([...accessIn(state.agents?.scopes ?? []), ...input.access])])
							: [];
					requests.push({ ...pin, scopes });
				}
				if (input.method !== "oauth" || !requests.length)
					throw new SignInProblem("Select a Google app registration.");
				const valueFor: Target = {
					requests,
					email: state.email,
					revision: state.revision,
					generation: provider.generation,
				};
				const signIns = await ctx.get(CredentialSignIns, { person: by.person });
				const { admittedOrigin } = ctx;
				return signIns.start(
					{
						flow: FLOW,
						method: input.method,
						thing,
						target: { key: "account", value: valueFor },
						...(admittedOrigin === undefined ? {} : { browserOrigin: admittedOrigin }),
					},
					ctx,
				);
			}
			async function finishSignIn({ attempt }: { attempt: AttemptId }, ctx: Context) {
				const by = authorizer();
				return serial(thing, ctx, async () => {
					const provider = requireBackend(current());
					const before = now();
					const cache = { ...tokens.get(thing) };
					const pins: Pin[] = [];
					const validate = async () => {
						for (const pin of pins) {
							if (value(await provider.check(pin.binding, ctx)).revision !== pin.revision)
								throw new SignInProblem(changed);
						}
						if (current() !== provider) throw new SignInProblem(changed);
					};
					const { token, metadata } = await saveSignInCredential(
						{ person: by.person, attempt, flow: FLOW, thing, binding: "thing" },
						async (credential) => {
							const { revision, generation, grants } = credential as Signed;
							if (before.revision !== revision || provider.generation !== generation || !grants.length)
								throw new SignInProblem(changed);
							const next = { ...before, revision: uuidv7() };
							const refresh = await read(ctx);
							for (const grant of grants) {
								const { identity, email, binding, scopes, access } = grant;
								const use = USES.find((u) => binding.purpose === PURPOSE[u]);
								if (
									!use ||
									binding.by.consumer !== thing ||
									binding.by.person !== by.person ||
									binding.by.workspace !== workspace
								)
									throw new SignInProblem(changed);
								pins.push({ binding, revision: grant.revision });
								if (next.identity && next.identity !== identity)
									throw new SignInProblem(
										`You signed in as ${email}, but this is ${next.email}. Add another Google account for it.`,
									);
								next.email = email;
								next.identity = identity;
								next[use] = { binding: { ...binding, purpose: PURPOSE[use] }, scopes, status: "connected" };
								refresh[use] = grant.refresh;
								cache[use] = { generation, revision: grant.revision, access };
							}
							await validate();
							return { value: refresh, metadata: next };
						},
						ctx,
					);
					// The vault write yielded. Check both rounds again before selecting this candidate.
					try {
						await validate();
					} catch (error) {
						await (await ctx.get(Secrets, {})).remove({ thing, token }, ctx);
						throw error;
					}
					await replace(before, { ...metadata, token }, ctx);
					tokens.set(thing, cache);
					return null;
				});
			}
			async function disconnect(ctx: Context) {
				return serial(thing, ctx, async () => {
					const before = now();
					// Revocation at Google would also sign out other clients in the project. Forget only this thing.
					await replace(before, { ...empty, revision: uuidv7() }, ctx);
					return before.email;
				});
			}
			return {
				state: stored.value,
				access,
				disconnect,
				registrations,
				startSignIn: (input: Parameters<typeof startSignIn>[0], ctx: Context) =>
					startSignIn(input, ctx).catch(forPage),
				finishSignIn: (input: { attempt: AttemptId }, ctx: Context) => finishSignIn(input, ctx).catch(forPage),
			};
		},
	};
}
