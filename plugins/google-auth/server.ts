import { callerKeyOf, contribute, defineFacet, type ThingId, uuidv7 } from "@earendil-works/pi-roam/v1";
import { Gives, Http, ThingBlocks } from "@earendil-works/pi-roam/v1/server";
import { Secrets, withSecret } from "@earendil-works/pi-roam/v1/server/secrets";
import {
	type Authorizer,
	type Backend,
	type Binding,
	type Context,
	GoogleOAuth,
	type Pin,
	type Purpose,
	type Request,
	type Result,
} from "./contract.server.ts";
import { NEXT_PATH, Registration } from "./contract.ts";
import { type Client, GoogleProblem, type Hops, type Round, renew, signIn } from "./oauth.ts";
import { authPlugin } from "./plugin.ts";
import { Store, serveStore } from "./store.ts";

const changed = () => new GoogleProblem("This Google registration changed. Try again.", "changed");
const denied = () =>
	new GoogleProblem(
		"Google registration unavailable. Check the registration and the connecting person’s permissions.",
		"permission",
	);

// Permission comes from the person who delegated access, not from the calling agent or a scheduler's server principal.
async function authorized({ workspace, person, consumer }: Authorizer, ctx: Context, purpose?: Purpose) {
	const { answers } = await ctx.get(Gives, { workspace, callerKey: callerKeyOf({ kind: "person", person }) });
	// Before Make there is no book to manage. Only a Contacts draft can use Make authority.
	if (consumer === `make:catherder.contacts.book:${workspace}` && (!purpose || purpose === "google-contacts")) {
		if (!answers.value[workspace]?.makes?.some((kind) => kind === "catherder.contacts.book")) throw denied();
		return answers;
	}
	const account = answers.value[consumer];
	if (
		!account?.ticks.includes("manage") ||
		(await ctx.get(ThingBlocks, { thing: consumer, kind: account.kind })).judged.value.block
	)
		throw denied();
	return answers;
}
async function entryFor(by: Authorizer, registration: ThingId, purpose: Purpose, ctx: Context) {
	const answers = await authorized(by, ctx, purpose);
	const block = await ctx.get(ThingBlocks, { thing: registration, kind: Registration.name });
	const entries = (await ctx.get(Store, {})).entries.value;
	const answer = answers.value[registration];
	const entry = entries[registration];
	if (!entry || answer?.kind !== Registration.name || !answer.ticks.includes("use") || block.judged.value.block)
		throw denied();
	if (entry.agentMarked !== (purpose === "drive-agents"))
		throw new GoogleProblem("Choose the appropriate Google client for people or AI agents.", "permission");
	return entry;
}
async function check(binding: Binding, ctx: Context) {
	const entry = await entryFor(binding.by, binding.registration, binding.purpose, ctx);
	if (binding.client !== entry.clientId || binding.web !== entry.web) throw changed();
	return entry;
}
async function pinned({ binding, revision }: Pin, ctx: Context) {
	const entry = await check(binding, ctx);
	if (entry.revision !== revision) throw changed();
	return entry;
}
async function client(pin: Pin, ctx: Context): Promise<Client> {
	const { web, redirects, clientId: id, token } = await pinned(pin, ctx);
	const secret = await withSecret(
		await ctx.get(Secrets, {}),
		{ thing: pin.binding.registration, token },
		(bytes) => new TextDecoder().decode(bytes),
		ctx,
	);
	return { web, redirects, id, secret };
}
const scope = "https://www.googleapis.com/auth/";
const agentScopes = new Set(
	["drive", "drive.readonly", "drive.file", "documents", "spreadsheets", "presentations"].map((s) => scope + s),
);
const identity = ["openid", "email"];
// Consumers choose a purpose, never an arbitrary OAuth scope or endpoint.
function scopesFor({ binding, scopes }: Request) {
	switch (binding.purpose) {
		case "drive-view":
			return [...identity, `${scope}drive`];
		case "gmail-imap":
			return [...identity, "https://mail.google.com/"];
		case "google-contacts":
			return [...identity, `${scope}contacts`];
		case "google-calendar":
			return [...identity, `${scope}calendar.events.owned`];
		case "drive-agents": {
			const services = scopes.filter((s) => !identity.includes(s));
			if (!services.length || !services.every((s) => agentScopes.has(s))) throw denied();
			return [...identity, ...new Set(services)];
		}
		default:
			throw denied();
	}
}
async function round(request: Request, ctx: Context): Promise<Round> {
	const scopes = scopesFor(request);
	const enough = (granted: readonly string[]) =>
		request.binding.purpose === "drive-agents"
			? granted.some((s) => agentScopes.has(s) && s !== `${scope}drive.file` && s !== `${scope}drive.readonly`) ||
				(granted.includes(`${scope}drive.file`) && granted.includes(`${scope}drive.readonly`))
			: scopes.every((s) => granted.includes(s));
	return { client: await client(request, ctx), scopes, enough };
}

/** Errors crossing the bundle boundary are tagged data, not provider bodies or instanceof checks across copies. */
async function safely<T>(work: () => Promise<T>): Promise<Result<T>> {
	try {
		return { ok: true, value: await work() };
	} catch (e) {
		return e instanceof GoogleProblem
			? { ok: false, code: e.code, message: e.message }
			: { ok: false, code: "unavailable", message: "Google sign-in is unavailable. Try again later." };
	}
}

function backend(hops: Hops, lifetime: AbortSignal): Backend {
	const generation = uuidv7();
	return {
		generation,
		choices: (by, ctx) =>
			safely(async () => {
				const answers = await authorized(by, ctx);
				const entries = (await ctx.get(Store, {})).entries.value;
				const choices = [];
				for (const [key, answer] of Object.entries(answers.value)) {
					const id = key as ThingId;
					if (answer.kind !== Registration.name || !answer.ticks.includes("use") || !entries[id]) continue;
					if ((await ctx.get(ThingBlocks, { thing: id, kind: Registration.name })).judged.value.block) continue;
					const { clientId, web, agentMarked } = entries[id];
					choices.push({ id, name: answer.name, clientId, web, agentMarked });
				}
				return choices.sort((a, b) => a.name.localeCompare(b.name));
			}),
		bind: (by, registration, purpose, ctx) =>
			safely(async () => {
				const { clientId: client, web, revision } = await entryFor(by, registration, purpose, ctx);
				return { binding: { by, registration, purpose, client, web }, revision };
			}),
		check: (binding, ctx) => safely(async () => ({ binding, revision: (await check(binding, ctx)).revision })),
		signIn: (requests, hint, interaction, ctx) =>
			safely(async () => {
				const [first, second] = requests;
				if (!first || requests.length > 2) throw denied();
				if (second) {
					const a = first.binding,
						b = second.binding;
					if (
						a.purpose !== "drive-view" ||
						b.purpose !== "drive-agents" ||
						a.client === b.client ||
						a.by.consumer !== b.by.consumer ||
						a.by.person !== b.by.person ||
						a.by.workspace !== b.by.workspace
					)
						throw denied();
				}
				const rounds = await Promise.all(requests.map((req) => round(req, ctx)));
				const signal = AbortSignal.any([lifetime, interaction.signal, AbortSignal.timeout(600000)]);
				signal.throwIfAborted();
				const grants = await signIn(rounds, hint, { ...interaction, signal }, hops, NEXT_PATH);
				await Promise.all(requests.map((request) => pinned(request, ctx)));
				signal.throwIfAborted();
				return grants.map((g, i) => {
					const { binding, revision } = requests[i]!;
					return { ...g, binding, revision };
				});
			}),
		renew: (request, refresh, ctx) =>
			safely(async () => {
				if (request.binding.by.consumer.startsWith("make:")) throw denied();
				const scopes = scopesFor(request);
				const signal = ctx.abortSignal ? AbortSignal.any([ctx.abortSignal, lifetime]) : lifetime;
				const renewed = await renew(await client(request, ctx), refresh, signal, scopes).catch(async (error) => {
					// An error from a superseded secret must not expire the saved grant.
					await pinned(request, ctx);
					throw error;
				});
				const { revision } = await check(request.binding, ctx);
				signal.throwIfAborted();
				// Google may have already invalidated the old refresh token. Keep its successor even if the
				// registration rotated during the exchange, but never let stale access reach Drive.
				return revision === request.revision ? renewed : { ...renewed, access: null };
			}),
	};
}
export default defineFacet((host) => {
	serveStore(host);
	const hops: Hops = new Map();
	host.serve(GoogleOAuth, { compose: (entries) => new Map(entries.map(({ plugin, value }) => [plugin, value])) });
	contribute(host, authPlugin.id("provider"), (self) => {
		const lifetime = new AbortController();
		self.open(
			async () => {},
			() => {
				lifetime.abort();
				hops.clear();
			},
		);
		self.contribute(GoogleOAuth, backend(hops, lifetime.signal));
		self.contribute(Http, {
			routes: {
				[`GET ${NEXT_PATH}`]: {
					crossSite: true,
					handler: async ({ method, query, origin, path }) => {
						const state = query.get("state") ?? "";
						const next =
							method === "GET" && query.size === new Set(query.keys()).size ? hops.get(state) : undefined;
						if (!next) return { kind: "error", status: 400 };
						hops.delete(state);
						const headers = { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" };
						return { kind: "redirect", to: await next(new URL(`${path}?${query}`, origin)), headers };
					},
				},
			},
		});
	});
});
