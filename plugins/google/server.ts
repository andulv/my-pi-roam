import {
	arr,
	bool,
	contribute,
	defineFacet,
	invalid,
	method,
	obj,
	oneOf,
	type PersonId,
	reportError,
	type Static,
	sleep,
	str,
} from "@earendil-works/pi-roam/v1";
import { flowOf } from "@earendil-works/pi-roam/v1/auth";
import { Http, OneThing, serveRequestTypes, thingServer } from "@earendil-works/pi-roam/v1/server";
import {
	type CredentialFlow,
	CredentialFlows,
	CredentialSignIns,
	saveSignInCredential,
} from "@earendil-works/pi-roam/v1/server/auth";
import { Secrets, withSecret } from "@earendil-works/pi-roam/v1/server/secrets";
import { AccountKind, type Answer, Approval, ClientKind, DRIVES, type File, SHARED } from "./contract.ts";
import { type Json, records, text } from "./json.ts";
import { callTool, listTools, McpProblem, type Question, type Round, type Tool, Unauthorized } from "./mcp.ts";
import { messages } from "./messages.ts";
import * as google from "./oauth.ts";
import { googlePlugin } from "./plugin.ts";
import { ACCESS_NAMES, accessIn, FOLDER, mimeOf, SERVICE_NAMES, type Service, scopesFor } from "./services.ts";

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
const Grant = googlePlugin.thingValue(AccountKind, "grant", { version: 1, schema: Kept, empty: NOTHING });

const ClientRow = obj({ id: str(), web: bool(), token: str() });
const Clients = googlePlugin.table("clients", {
	version: 1,
	columns: { slot: str(), id: str(), web: bool(), token: str() },
	key: ["slot"],
});
/** The Pi's one OAuth client. Server code only. */
const ClientStore = googlePlugin.local("client-store", {
	version: 1,
	params: {},
	members: { client: ClientRow, keep: method(ClientRow) },
});

const said = (error: unknown): string => {
	if (error instanceof google.GoogleProblem || error instanceof McpProblem) return error.message;
	throw error;
};
const fileIn = (value: unknown): File => {
	const file = (value ?? {}) as Json;
	const target = (file.shortcutDetails ?? {}) as Json;
	return {
		id: text(target.targetFileId) || text(file.id),
		title: text(file.title) || text(file.name),
		mimeType: text(target.targetMimeType) || text(file.mimeType),
		parentId: text(file.parentId),
		owner: text(file.owner),
		modified: text(file.modifiedTime),
		size: Number(file.fileSize) || 0,
		shortcut: text(target.targetFileId) !== "",
	};
};
/** Google sorts by date or relevance only: folders first here, then by name. */
const byName = (a: File, b: File) =>
	Number(b.mimeType === FOLDER) - Number(a.mimeType === FOLDER) ||
	a.title.localeCompare(b.title, undefined, { numeric: true, sensitivity: "base" });

const PAGES = 10;

export default defineFacet((host, self) => {
	serveRequestTypes(self, [Approval]);

	host.serve(ClientStore, (_params, self) => {
		const rows = self.table(Clients);
		const client = self.writable({ id: "", web: false, token: "" });
		self.open(
			async (ctx) => {
				const row = await self.tx((tx) => tx.get(rows, { slot: "one" }), ctx);
				if (row) client.set({ id: row.id, web: row.web, token: row.token });
			},
			() => {},
		);
		return {
			client: self.derive([client], ([now]) => now),
			keep: async (next, ctx) => {
				await self.tx(async (tx) => {
					tx.put(rows, { slot: "one", ...next });
				}, ctx);
				client.set(next);
				return null;
			},
		};
	});

	const textOf = (bytes: Uint8Array): string => new TextDecoder().decode(bytes);
	const secretOf = (bytes: Uint8Array): string => JSON.parse(textOf(bytes));
	type Ctx = Parameters<CredentialFlow["run"]>[2];
	async function clientNow(ctx: Ctx): Promise<google.Client> {
		const { client } = await ctx.get(ClientStore, {});
		const { id, token, web } = client.value;
		if (!id) throw new google.GoogleProblem("Google sign-in isn't set up on this Pi yet.");
		const { thing } = await ctx.get(OneThing, { kind: ClientKind.name });
		const kept = await withSecret(await ctx.get(Secrets, {}), { thing: thing.value, token }, textOf, ctx);
		return { id, web, ...google.readKept(kept) };
	}

	const flow: CredentialFlow = {
		flow: FLOW,
		methods: [{ method: "oauth", label: messages.message("signInGoogle"), browser: true }],
		failures: "own",
		run: async (interaction, { target }, ctx) =>
			google.signIn(await clientNow(ctx), target as { scopes: string[]; email: string }, interaction),
	};
	contribute(host, googlePlugin.id("page"), (self) => {
		self.contribute(CredentialFlows, [flow]);
		self.contribute(Http, { csp: { "frame-src": ["https://docs.google.com", "https://drive.google.com"] } });
	});

	thingServer(host, ClientKind, {
		implement: ({ self, thing }) => {
			const store = self.get(ClientStore, {});
			return {
				client: () => self.derive([store.client], ([{ id }]) => id),
				setClient: async ({ file }, ctx) => {
					try {
						const client = google.readClient(file);
						const { id, web } = client;
						const secrets = await ctx.get(Secrets, {});
						const before = store.client.value.token;
						const token = await secrets.put(
							{ thing, value: new TextEncoder().encode(google.keptClient(client)) },
							ctx,
						);
						await store.keep({ id, web, token }, ctx);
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
		values: [Grant],
		implement: ({ caller, self, thing }) => {
			const grant = Grant.at(self, thing);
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

			/** A token Google takes now, renewed once for all who ask meanwhile. `refused`: one it just turned down. */
			async function access(ctx: Ctx, refused = ""): Promise<string> {
				for (;;) {
					const { client: made, status, token } = grant.value.value;
					if (status !== "connected") throw new google.GoogleProblem("This Google account isn't connected.");
					const shared = tokens.get(token);
					const known = await shared?.catch(() => undefined);
					if (known && known.until > Date.now() && known.token !== refused) return known.token;
					// Somebody else began to renew it meanwhile, or failed to: look again.
					if (tokens.get(token) !== shared) continue;
					const asked = (async () => {
						const now = await clientNow(ctx);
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
							await grant.update((kept) => (kept.token === token ? { ...kept, status: "expired" } : kept), ctx);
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
					const token = await access(ctx);
					return await send(token).catch(async (error: unknown) => {
						// Refused before anything was done, so a second try repeats nothing.
						if (error instanceof Unauthorized) return send(await access(ctx, token));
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

			type Failure = { kind: "failed"; text: string } | { kind: "ask"; question: Question };
			const oneFile = (round: Round): { kind: "file"; file: File } | Failure =>
				round.kind === "done" ? { kind: "file", file: fileIn(round.value) } : round;

			return {
				info: () =>
					self.derive([grant.value, store.client, client.thing], ([{ email, scopes, status }, { id }, thing]) => ({
						email,
						status,
						access: accessIn(scopes),
						client: thing,
						ready: id !== "",
					})),
				browse: async ({ answer, folder }, ctx) => {
					const files: File[] = [];
					let pageToken = "";
					for (let page = 0; page < PAGES; page++) {
						const drives = folder === DRIVES;
						const query =
							folder === SHARED ? "sharedWithMe = true" : `parentId = '${folder.replace(/[^\w-]/g, "")}'`;
						const round = await call(
							"drive",
							drives ? "list_shared_drives" : "search_files",
							{
								pageSize: 100,
								...(drives ? {} : { query, excludeContentSnippets: true }),
								...(pageToken ? { pageToken } : {}),
							},
							answer,
							ctx,
						);
						if (round.kind !== "done") return round;
						const found = round.value as Json;
						for (const one of records(drives ? found.sharedDrives : found.files))
							files.push(drives ? { ...fileIn(one), mimeType: FOLDER } : fileIn(one));
						pageToken = text(found.nextPageToken);
						if (!pageToken) break;
					}
					// Pages can repeat a file.
					const unique = [...new Map(files.map((file) => [file.id, file])).values()];
					return { kind: "files", files: unique.sort(byName), more: pageToken !== "" };
				},
				find: async ({ answer, id }, ctx) =>
					oneFile(
						await call("drive", "get_file_metadata", { fileId: id, excludeContentSnippets: true }, answer, ctx),
					),
				create: async ({ answer, folder, title, type }, ctx) =>
					oneFile(
						await call(
							"drive",
							"create_file",
							{ title, contentMimeType: mimeOf(type), ...(folder ? { parentId: folder } : {}) },
							answer,
							ctx,
						),
					),
				tools: () => self.derive([tools], ([now]) => now),
				look: (args, ctx) => run(true, args, ctx),
				change: (args, ctx) => run(false, args, ctx),
				startSignIn: async ({ access, method }, ctx) => {
					const { email, scopes } = grant.value.value;
					// What was granted before is asked for again: a new sign-in replaces the old one.
					const wanted = ACCESS_NAMES.filter((one) => access.includes(one) || accessIn(scopes).includes(one));
					const signIns = await ctx.get(CredentialSignIns, { person: personOf(caller) });
					const { admittedOrigin } = ctx;
					return signIns.start(
						{
							flow: FLOW,
							method,
							thing,
							target: { key: "account", value: { scopes: scopesFor(wanted), email } },
							...(admittedOrigin === undefined ? {} : { browserOrigin: admittedOrigin }),
						},
						ctx,
					);
				},
				finishSignIn: async ({ attempt }, ctx) => {
					const before = grant.value.value;
					const { metadata, token } = await saveSignInCredential(
						{ person: personOf(caller), attempt, flow: FLOW, thing, binding: "thing" },
						(credential) => {
							const { refresh, ...about } = credential as google.Grant;
							return { value: refresh, metadata: about };
						},
						ctx,
					);
					const secrets = await ctx.get(Secrets, {});
					if (before.email && before.email !== metadata.email) {
						await secrets.remove({ thing, token }, ctx);
						const text = `You signed in as ${metadata.email}, but this is ${before.email}. Add another Google account for it.`;
						throw invalid("args", text);
					}
					await grant.update(() => ({ ...metadata, token, status: "connected" }), ctx);
					if (before.token) await secrets.remove({ thing, token: before.token }, ctx);
					return null;
				},
				disconnect: async (_args, ctx) => {
					const { token } = grant.value.value;
					if (!token) return null;
					const secrets = await ctx.get(Secrets, {});
					// Pi forgets the sign-in even when Google can't be told.
					await withSecret(secrets, { thing, token }, secretOf, ctx)
						.then(google.revoke)
						.catch((error: unknown) => reportError("Google: a sign-in wasn't revoked", error, ctx));
					await grant.update(() => NOTHING, ctx);
					tokens.delete(token);
					await secrets.remove({ thing, token }, ctx);
					return null;
				},
			};
		},
	});
});

type CallOf = { service: Service; tool: string; args: Json; answer?: Answer | undefined };
const UNSURE = " It isn't clear whether anything was done. Look at the file before you try again.";
const LIMITED =
	" (This account lets Pi rename, move, share or trash only files that Pi created. For others, a person ticks “Organize Drive” under Add access.)";

function personOf(caller: { readonly kind: string; readonly person?: PersonId }): PersonId {
	if (caller.kind !== "person" || !caller.person) throw invalid("args", "Only a person can sign in to Google.");
	return caller.person;
}
