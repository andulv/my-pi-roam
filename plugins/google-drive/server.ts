import { randomUUID } from "node:crypto";
import {
	arr,
	bool,
	contribute,
	defineFacet,
	forbidden,
	invalid,
	method,
	obj,
	oneOf,
	type PersonId,
	type PiRoamPrincipal,
	reportError,
	type Static,
	sleep,
	str,
} from "@earendil-works/pi-roam/v1";
import { flowOf } from "@earendil-works/pi-roam/v1/auth";
import {
	Http,
	type HttpRequest,
	OneThing,
	serveRequestTypes,
	Things,
	thingServer,
} from "@earendil-works/pi-roam/v1/server";
import {
	type CredentialFlow,
	CredentialFlows,
	CredentialSignIns,
	saveSignInCredential,
} from "@earendil-works/pi-roam/v1/server/auth";
import { Secrets, withSecret } from "@earendil-works/pi-roam/v1/server/secrets";
import { SignIns } from "@earendil-works/pi-roam/v1/server/sign-in";
import {
	AccountKind,
	type Answer,
	Approval,
	ClientKind,
	NEXT_PATH,
	UPLOAD_PATH,
	type Uploaded,
	Use,
} from "./contract.ts";
import { type Files, overDrive, overTools } from "./files.ts";
import type { Json } from "./json.ts";
import { callTool, listTools, McpProblem, type Round, type Tool } from "./mcp.ts";
import { messages } from "./messages.ts";
import * as google from "./oauth.ts";
import { googlePlugin } from "./plugin.ts";
import { driveWith, Unauthorized } from "./rest.ts";
import { ACCESS_NAMES, accessIn, SERVICE_NAMES, type Service, scopesFor, UNNAMED, VIEW_SCOPE } from "./services.ts";

const FLOW = flowOf(AccountKind);

/** An account's sign-in: its secret is in the vault under `token`, the rest says what it is good for. */
const Kept = obj({
	token: str(),
	email: str(),
	scopes: arr(str()),
	client: str(),
	status: oneOf("new", "connected", "expired"),
});
const NOTHING: Static<typeof Kept> = { token: "", email: "", scopes: [], client: "", status: "new" };
/** What agents have, over the client for them. */
const Grant = googlePlugin.thingValue(AccountKind, "grant", { version: 1, schema: Kept, empty: NOTHING });
/** What the Drive view has for itself, over a client of its own. */
const ViewGrant = googlePlugin.thingValue(AccountKind, "view-grant", { version: 1, schema: Kept, empty: NOTHING });

const ClientRow = obj({ id: str(), web: bool(), token: str() });
const Clients = googlePlugin.table("clients", {
	version: 1,
	columns: { slot: str(), id: str(), web: bool(), token: str() },
	key: ["slot"],
});
/** The Pi's OAuth clients. Server code only. */
const ClientStore = googlePlugin.local("client-store", {
	version: 2,
	params: {},
	members: { agents: ClientRow, view: ClientRow, keep: method(obj({ use: Use, client: ClientRow })) },
});
/** Each one's row. The first version knew only the one for agents. */
const SLOTS = { agents: "one", view: "view" } as const;

const said = (error: unknown): string => {
	if (error instanceof google.GoogleProblem || error instanceof McpProblem) return error.message;
	throw error;
};
/** An upload its address waits for. */
type Pending = { readonly person: PersonId; readonly run: (request: HttpRequest, ctx: Ctx) => Promise<Uploaded> };
type Ctx = Parameters<CredentialFlow["run"]>[2];
/** How long an upload's address waits for its file. */
const WAITS = 10 * 60_000;

export default defineFacet((host, self) => {
	serveRequestTypes(self, [Approval]);

	host.serve(ClientStore, (_params, self) => {
		const rows = self.table(Clients);
		const none = { id: "", web: false, token: "" };
		const clients = { agents: self.writable(none), view: self.writable(none) };
		self.open(
			async (ctx) => {
				for (const use of USES) {
					const row = await self.tx((tx) => tx.get(rows, { slot: SLOTS[use] }), ctx);
					if (row) clients[use].set({ id: row.id, web: row.web, token: row.token });
				}
			},
			() => {},
		);
		return {
			agents: self.derive([clients.agents], ([now]) => now),
			view: self.derive([clients.view], ([now]) => now),
			keep: async ({ client, use }, ctx) => {
				await self.tx(async (tx) => {
					tx.put(rows, { slot: SLOTS[use], ...client });
				}, ctx);
				clients[use].set(client);
				return null;
			},
		};
	});

	const textOf = (bytes: Uint8Array): string => new TextDecoder().decode(bytes);
	const secretOf = (bytes: Uint8Array): string => JSON.parse(textOf(bytes));
	async function clientNow(use: Use, ctx: Ctx): Promise<google.Client> {
		const store = await ctx.get(ClientStore, {});
		const { id, token, web } = store[use].value;
		if (!id) throw new google.GoogleProblem("Google sign-in isn't set up on this Pi yet.");
		const { thing } = await ctx.get(OneThing, { kind: ClientKind.name });
		const kept = await withSecret(await ctx.get(Secrets, {}), { thing: thing.value, token }, textOf, ctx);
		return { id, web, ...google.readKept(kept) };
	}

	const flow: CredentialFlow = {
		flow: FLOW,
		methods: [{ method: "oauth", label: messages.message("signInGoogle"), browser: true }],
		failures: "own",
		run: async (interaction, { target }, ctx) => {
			const { email, scopes, view } = target as SignInFor;
			const uses = USES.filter((use) => (use === "view" ? view : scopes.length > 0));
			const rounds = await Promise.all(
				uses.map(async (use) => ({
					client: await clientNow(use, ctx),
					scopes: use === "view" ? ["openid", "email", VIEW_SCOPE] : scopes,
					enough: (granted: readonly string[]) =>
						use === "view" ? granted.includes(VIEW_SCOPE) : accessIn(granted).length > 0,
				})),
			);
			const grants = await google.signIn(rounds, email, interaction, hops, NEXT_PATH);
			return Object.fromEntries(uses.map((use, at) => [use, grants[at]!]));
		},
	};
	const hops: google.Hops = new Map();
	const uploads = new Map<string, Pending>();
	contribute(host, googlePlugin.id("page"), (self) => {
		self.contribute(CredentialFlows, [flow]);
		self.contribute(Http, {
			csp: { "frame-src": ["https://docs.google.com", "https://drive.google.com"] },
			routes: {
				// The browser comes from Google, for nobody: only a sign-in under way knows its state, once.
				[`GET ${NEXT_PATH}`]: {
					crossSite: true,
					handler: async ({ method, query }) => {
						const state = query.get("state") ?? "";
						const next = method === "GET" ? hops.get(state) : undefined;
						if (!next) return { kind: "error", status: 400 };
						hops.delete(state);
						const headers = { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" };
						return { kind: "redirect", to: await next(new URL(`${NEXT_PATH}?${query}`, "http://pi")), headers };
					},
				},
				[`PUT ${UPLOAD_PATH}/:key`]: {
					handler: async (request, ctx) => {
						const { key = "" } = request.params;
						const upload = uploads.get(key);
						const by = ctx.principal as PiRoamPrincipal | undefined;
						if (!upload || by?.kind !== "person" || by.person !== upload.person)
							return { kind: "error", status: 403 };
						uploads.delete(key);
						return { kind: "json", value: await upload.run(request, ctx as Ctx) };
					},
				},
			},
		});
	});

	thingServer(host, ClientKind, {
		implement: ({ self, thing }) => {
			const store = self.get(ClientStore, {});
			return {
				client: () => self.derive([store.agents], ([{ id }]) => id),
				view: () => self.derive([store.view], ([{ id }]) => id),
				setClient: async ({ file, use }, ctx) => {
					try {
						const client = google.readClient(file);
						const { id, web } = client;
						if (store[use === "view" ? "agents" : "view"].value.id === id)
							return { error: "This client is in the other place already. Google wants one for agents alone." };
						const secrets = await ctx.get(Secrets, {});
						const before = store[use].value.token;
						const token = await secrets.put(
							{ thing, value: new TextEncoder().encode(google.keptClient(client)) },
							ctx,
						);
						await store.keep({ use, client: { id, web, token } }, ctx);
						if (before) await secrets.remove({ thing, token: before }, ctx);
						return { error: "" };
					} catch (error) {
						return { error: said(error) };
					}
				},
			};
		},
	});

	// Google's own words for its tools, read once and again after a failure.
	const catalog = new Map<Service, Promise<Tool[]>>();
	const toolsOf = (service: Service) => {
		const known = catalog.get(service);
		if (known) return known;
		const asked = listTools(service);
		catalog.set(service, asked);
		asked.catch(() => catalog.delete(service));
		return asked;
	};

	/** The short-lived tokens, by the vault token of the sign-in they came from. */
	const tokens = new Map<string, Promise<google.Access>>();

	thingServer(host, AccountKind, {
		values: [Grant, ViewGrant],
		implement: ({ caller, self, thing }) => {
			const grant = Grant.at(self, thing);
			const viewGrant = ViewGrant.at(self, thing);
			const grants = { agents: grant, view: viewGrant };
			const store = self.get(ClientStore, {});
			const client = self.get(OneThing, { kind: ClientKind.name });

			const tools = self.writable<Tool[]>([]);
			const load = async (ctx: Ctx) => {
				const { scopes, status } = grant.value.value;
				const granted = status === "connected" ? accessIn(scopes) : [];
				const services = SERVICE_NAMES.filter((one) => granted.includes(one));
				try {
					tools.set((await Promise.all(services.map(toolsOf))).flat());
				} catch {
					// Google can't be reached: once more in a while.
					await sleep(15_000, ctx);
					await load(ctx);
				}
			};
			self.onLive(load);
			self.on(grant.value, (_grant, ctx) => load(ctx));

			/** Renames the account, unless somebody gave it a name of their own. */
			const rename = async (from: string, name: string, ctx: Ctx) => {
				const things = await ctx.get(Things, {});
				if ((await things.nameOf({ thing }, ctx)) === from) await things.rename({ thing, name }, ctx);
			};
			const nameIt = async (ctx: Ctx) => {
				const email = grant.value.value.email || viewGrant.value.value.email;
				if (email) await rename(UNNAMED, email, ctx);
			};
			self.onLive(nameIt);
			self.on(grant.value, (_grant, ctx) => nameIt(ctx));
			self.on(viewGrant.value, (_grant, ctx) => nameIt(ctx));

			/** A token Google takes now, renewed once for all who ask meanwhile. `refused`: one it just turned down. */
			async function access(use: Use, ctx: Ctx, refused = ""): Promise<string> {
				for (;;) {
					const { client: made, status, token } = grants[use].value.value;
					if (status !== "connected") throw new google.GoogleProblem("This Google account isn't connected.");
					const shared = tokens.get(token);
					const known = await shared?.catch(() => undefined);
					if (known && known.until > Date.now() && known.token !== refused) return known.token;
					// Somebody else began to renew it meanwhile, or failed to: look again.
					if (tokens.get(token) !== shared) continue;
					const asked = (async () => {
						const now = await clientNow(use, ctx);
						if (made !== now.id)
							throw new google.GrantGone(
								"This Pi signs in to Google with another client now. Connect the account again.",
							);
						const secrets = await ctx.get(Secrets, {});
						return google.renew(now, await withSecret(secrets, { thing, token }, secretOf, ctx));
					})();
					tokens.set(token, asked);
					try {
						return (await asked).token;
					} catch (error) {
						if (error instanceof google.GrantGone)
							await grants[use].update(
								(kept) => (kept.token === token ? { ...kept, status: "expired" } : kept),
								ctx,
							);
						if (tokens.get(token) === asked) tokens.delete(token);
						throw error;
					}
				}
			}

			async function call(
				service: Service,
				tool: string,
				args: Json,
				answer: Answer | undefined,
				ctx: Ctx,
			): Promise<Round> {
				const send = (token: string) => callTool(service, token, tool, args, answer, ctx.abortSignal);
				try {
					const token = await access("agents", ctx);
					return await send(token).catch(async (error: unknown) => {
						// Refused before anything was done, so a second try repeats nothing.
						if (error instanceof Unauthorized) return send(await access("agents", ctx, token));
						throw error;
					});
				} catch (error) {
					if (error instanceof Unauthorized)
						return {
							kind: "failed",
							text: "Google refused Pi's sign-in. Its OAuth client needs “Use this client for an AI-powered agent” ticked in Google Cloud, under Clients. An older client may not offer that: then create another one in the same project.",
						};
					return {
						kind: "failed",
						text: said(error) + (error instanceof McpProblem && !error.sure ? UNSURE : ""),
					};
				}
			}

			/** One of Google's tools, only as what it is: a tool that changes something never runs as a look. */
			async function run(reads: boolean, { answer, args, service, tool }: CallOf, ctx: Ctx): Promise<Round> {
				const known = (await toolsOf(service).catch(() => [])).find(({ name }) => name === tool);
				if (!known) return { kind: "failed", text: `Google has no tool ${tool} now.` };
				if (known.reads !== reads) return { kind: "failed", text: `${tool} needs the right to change files.` };
				const round = await call(service, tool, args, answer, ctx);
				const limited = service === "drive" && !reads && !accessIn(grant.value.value.scopes).includes("organize");
				return round.kind === "failed" && limited ? { ...round, text: round.text + LIMITED } : round;
			}

			/** Does `work` with a person's files: over the Drive API where the view has a client for it. */
			async function withFiles<T>(ctx: Ctx, work: (files: Files) => Promise<T>) {
				if (!store.view.value.id)
					return work(overTools((tool, args, answer) => call("drive", tool, args, answer, ctx)));
				const over = (token: string) => work(overDrive(driveWith(token, ctx.abortSignal), token, ctx.abortSignal));
				try {
					const token = await access("view", ctx);
					return await over(token).catch(async (error: unknown) => {
						// Refused before anything was done, so a second try repeats nothing.
						if (error instanceof Unauthorized) return over(await access("view", ctx, token));
						throw error;
					});
				} catch (error) {
					const text =
						error instanceof Unauthorized
							? "Google refused Pi's sign-in. Connect the account again."
							: said(error);
					return { kind: "failed" as const, text };
				}
			}

			return {
				info: () =>
					self.derive(
						[grant.value, viewGrant.value, store.agents, store.view, client.thing],
						([agents, view, { id }, { id: viewId }, thing]) => ({
							email: agents.email || view.email,
							status: agents.status,
							access: accessIn(agents.scopes),
							view: viewId === "" ? ("off" as const) : view.status,
							client: thing,
							ready: id !== "",
						}),
					),
				browse: ({ answer, folder }, ctx) => withFiles(ctx, (files) => files.list(folder, answer)),
				find: ({ answer, id }, ctx) => withFiles(ctx, (files) => files.find(id, answer)),
				create: ({ answer, ...what }, ctx) => withFiles(ctx, (files) => files.create(what, answer)),
				alter: ({ answer, how, id }, ctx) => withFiles(ctx, (files) => files.alter(id, how, answer)),
				copy: ({ answer, id }, ctx) => withFiles(ctx, (files) => files.copy(id, answer)),
				uploadTo: async ({ answer, ...what }, ctx) => {
					const by = ctx.principal as PiRoamPrincipal | undefined;
					if (by?.kind !== "person" || by.signIn === undefined)
						throw forbidden("google: an upload needs a sign-in");
					const key = randomUUID();
					uploads.set(key, {
						person: by.person,
						run: (request, ctx) =>
							withFiles(ctx, (files) => files.upload(what, request.body(Math.max(1, what.size)), answer)),
					});
					setTimeout(() => uploads.delete(key), WAITS).unref();
					const path = `${UPLOAD_PATH}/${key}`;
					return (await ctx.get(SignIns, {})).urlToken({ signIn: by.signIn, path }, ctx);
				},
				tools: () => self.derive([tools], ([now]) => now),
				look: (args, ctx) => run(true, args, ctx),
				change: (args, ctx) => run(false, args, ctx),
				startSignIn: async ({ access, method }, ctx) => {
					const agents = grant.value.value;
					const has = accessIn(agents.scopes);
					// What was granted before is asked for again: a new sign-in replaces the old one.
					const wanted = ACCESS_NAMES.filter((one) => access.includes(one) || has.includes(one));
					const more = agents.status !== "connected" || wanted.some((one) => !has.includes(one));
					const value: SignInFor = {
						email: agents.email || viewGrant.value.value.email,
						view: store.view.value.id !== "" && viewGrant.value.value.status !== "connected",
						scopes: store.agents.value.id && more && wanted.length > 0 ? scopesFor(wanted) : [],
					};
					if (!value.view && value.scopes.length === 0) throw invalid("args", "Tick what to add first.");
					const signIns = await ctx.get(CredentialSignIns, { person: personOf(caller) });
					const { admittedOrigin } = ctx;
					return signIns.start(
						{
							flow: FLOW,
							method,
							thing,
							target: { key: "account", value },
							...(admittedOrigin === undefined ? {} : { browserOrigin: admittedOrigin }),
						},
						ctx,
					);
				},
				finishSignIn: async ({ attempt }, ctx) => {
					// Kept as one first, as Pi takes a sign-in's outcome, then each by itself: they end apart.
					const { metadata, token: both } = await saveSignInCredential(
						{ person: personOf(caller), attempt, flow: FLOW, thing, binding: "thing" },
						(credential) => {
							const signed = credential as Partial<Record<Use, google.Grant>>;
							const about: Partial<Record<Use, Omit<google.Grant, "refresh">>> = {};
							const value: Partial<Record<Use, string>> = {};
							for (const use of USES) {
								const given = signed[use];
								if (!given) continue;
								const { refresh, ...rest } = given;
								about[use] = rest;
								value[use] = refresh;
							}
							return { value, metadata: about };
						},
						ctx,
					);
					const secrets = await ctx.get(Secrets, {});
					const refresh = await withSecret(
						secrets,
						{ thing, token: both },
						(bytes): Partial<Record<Use, string>> => JSON.parse(textOf(bytes)),
						ctx,
					);
					await secrets.remove({ thing, token: both }, ctx);
					const known = USES.map((use) => grants[use].value.value.email).find((email) => email !== "");
					const email = USES.map((use) => metadata[use]?.email).find((one) => one !== undefined);
					if (known && known !== email)
						throw invalid(
							"args",
							`You signed in as ${email}, but this is ${known}. Add another Google account for it.`,
						);
					for (const use of USES) {
						const about = metadata[use];
						if (!about) continue;
						const before = grants[use].value.value.token;
						const value = new TextEncoder().encode(JSON.stringify(refresh[use]));
						const token = await secrets.put({ thing, value }, ctx);
						await grants[use].update(() => ({ ...about, token, status: "connected" }), ctx);
						if (before) await secrets.remove({ thing, token: before }, ctx);
					}
					return null;
				},
				disconnect: async (_args, ctx) => {
					const secrets = await ctx.get(Secrets, {});
					for (const use of USES) {
						const { email, token } = grants[use].value.value;
						if (!token) continue;
						// Pi forgets the sign-in even when Google can't be told.
						await withSecret(secrets, { thing, token }, secretOf, ctx)
							.then(google.revoke)
							.catch((error: unknown) => reportError("Google: a sign-in wasn't revoked", error, ctx));
						await grants[use].update(() => NOTHING, ctx);
						tokens.delete(token);
						await secrets.remove({ thing, token }, ctx);
						// The next one to be connected here may be another.
						if (USES.every((one) => grants[one].value.value.email === "")) await rename(email, UNNAMED, ctx);
					}
					return null;
				},
			};
		},
	});
});

/** What a sign-in is for: the Drive view itself, and these scopes for agents. */
type SignInFor = { email: string; view: boolean; scopes: string[] };
/** The view's first: Google sends the browser on from there. */
const USES = ["view", "agents"] as const satisfies readonly Use[];

type CallOf = { service: Service; tool: string; args: Json; answer?: Answer | undefined };
const UNSURE = " It isn't clear whether anything was done. Look at the file before you try again.";
const LIMITED =
	" (This account lets Pi rename, move, share or trash only files that Pi created. For others, a person ticks “Organize Drive” under Add access.)";

function personOf(caller: { readonly kind: string; readonly person?: PersonId }): PersonId {
	if (caller.kind !== "person" || !caller.person) throw invalid("args", "Only a person can sign in to Google.");
	return caller.person;
}
