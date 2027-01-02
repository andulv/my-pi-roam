import { randomUUID } from "node:crypto";
import {
	contribute,
	defineFacet,
	forbidden,
	type PersonId,
	type PiRoamPrincipal,
	sleep,
} from "@earendil-works/pi-roam/v1";
import { Http, type HttpRequest, serveRequestTypes, Things, thingServer } from "@earendil-works/pi-roam/v1/server";
import { SignIns } from "@earendil-works/pi-roam/v1/server/sign-in";
import type { Context as Ctx } from "catherder-google-auth/server";
import { Connection, connections, SignInProblem } from "./connection.ts";
import { AccountKind, type Answer, Approval, UPLOAD_PATH, type Uploaded } from "./contract.ts";
import { type Files, overDrive, overTools } from "./files.ts";
import type { Json } from "./json.ts";
import { callTool, listTools, McpProblem, type Round, type Tool } from "./mcp.ts";
import { googlePlugin } from "./plugin.ts";
import { DriveProblem, driveWith, Unauthorized } from "./rest.ts";
import { accessIn, SERVICE_NAMES, type Service, UNNAMED } from "./services.ts";

const said = (error: unknown): string => {
	if (error instanceof SignInProblem || error instanceof DriveProblem || error instanceof McpProblem)
		return error.message;
	throw error;
};
/** An upload its address waits for. */
type Pending = {
	thing: string;
	readonly person: PersonId;
	readonly run: (request: HttpRequest, ctx: Ctx) => Promise<Uploaded>;
};

/** How long an upload's address waits for its file. */
const WAITS = 10 * 60_000;

export default defineFacet((host, self) => {
	serveRequestTypes(self, [Approval]);

	const accounts = connections(host);
	const uploads = new Map<string, Pending>();
	contribute(host, googlePlugin.id("page"), (self) => {
		self.contribute(Http, {
			csp: { "frame-src": ["https://docs.google.com", "https://drive.google.com"] },
			routes: {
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

	thingServer(host, AccountKind, {
		values: [Connection],
		deleted: async (thing) => {
			accounts.deleted(thing);
			for (const [key, upload] of uploads) if (upload.thing === thing) uploads.delete(key);
		},
		implement: (args) => {
			const { self, thing, caller } = args;
			const { state, access, startSignIn, finishSignIn, registrations, disconnect } = accounts.at(args);
			const grant = self.derive([state], ([s]) => s.agents);
			const tools = self.writable<Tool[]>([]);
			const load = async (ctx: Ctx) => {
				const { scopes, status } = grant.value ?? { scopes: [], status: "new" };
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
			self.on(grant, (_grant, ctx) => load(ctx));

			/** Renames the account, unless somebody gave it a name of their own. */
			const rename = async (from: string, name: string, ctx: Ctx) => {
				const things = await ctx.get(Things, {});
				if ((await things.nameOf({ thing }, ctx)) === from) await things.rename({ thing, name }, ctx);
			};
			const nameIt = async (ctx: Ctx) => {
				const email = state.value.email;
				if (email) await rename(UNNAMED, email, ctx);
			};
			self.onLive(nameIt);
			self.on(state, (_grant, ctx) => nameIt(ctx));

			async function call(
				service: Service,
				tool: string,
				args: Json,
				answer: Answer | undefined,
				ctx: Ctx,
			): Promise<Round> {
				const send = (token: string) => callTool(service, token, tool, args, answer, ctx.abortSignal);
				try {
					const token = await access(service, ctx);
					return await send(token).catch(async (error: unknown) => {
						// Refused before anything was done, so a second try repeats nothing.
						if (error instanceof Unauthorized) return send(await access(service, ctx, token));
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
				const limited = service === "drive" && !reads && !accessIn(grant.value?.scopes ?? []).includes("organize");
				return round.kind === "failed" && limited ? { ...round, text: round.text + LIMITED } : round;
			}

			/** Does `work` with a person's files: over the Drive API where the view has a client for it. */
			async function withFiles<T>(ctx: Ctx, work: (files: Files) => Promise<T>) {
				if (caller.kind !== "person") throw forbidden("Google Drive API access is for people only.");
				if (!state.value.view)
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
					self.derive([state], ([{ agents, view, email }]) => ({
						email,
						status: agents?.status ?? ("new" as const),
						access: accessIn(agents?.scopes ?? []),
						view: view?.status ?? ("off" as const),
					})),
				registrations,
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
						thing,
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
				startSignIn,
				finishSignIn,
				disconnect: async (_args, ctx) => {
					const email = await disconnect(ctx);
					for (const [key, upload] of uploads) if (upload.thing === thing) uploads.delete(key);
					if (email) await rename(email, UNNAMED, ctx);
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
