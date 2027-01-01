import {
	type Ctx,
	defineFacet,
	int,
	invalid,
	method,
	obj,
	type PiRoamPrincipal,
	ThingId,
} from "@earendil-works/pi-roam/v1";
import { ServerRuntime, thingServer } from "@earendil-works/pi-roam/v1/server";
import { Secrets } from "@earendil-works/pi-roam/v1/server/secrets";
import { type Account, connection, serveAuth } from "./auth.ts";
import { Calendar, Cloud, type Window } from "./contract.ts";
import { destroy, open } from "./database.ts";
import { add, CalendarError, check, date } from "./model.ts";
import { calendarPlugin } from "./plugin.ts";
import { provider } from "./providers.ts";
import { validateWindow } from "./recurrence.ts";

type Context = Ctx<PiRoamPrincipal>;
const Updates = calendarPlugin.local("updates", {
	version: 2,
	params: { thing: ThingId },
	members: {
		prepare: method(obj({ provider: Cloud })),
		revision: int(),
		notify: method(obj({})),
		clear: method(obj({})),
	},
});
function problem(e: unknown) {
	return e instanceof CalendarError
		? e.message
		: "Could not complete this change. Refresh the calendar before retrying.";
}
function bounds(range: Window) {
	validateWindow(range);
	// A day on either side protects all-day entries in other zones and near-midnight starts.
	const boundary = (day: string) => date(day).toZonedDateTime(range.zone).toInstant().toString();
	return [boundary(add(range.from, -1)), boundary(add(range.to, 1))] as const;
}
const ok = { error: "", id: "", count: 0 };
export function serverAt(base?: string) {
	return defineFacet((host) => {
		serveAuth(host);
		// Serialize writes (including refresh-token rotation) across every holder of the same calendar.
		const busy = new Set<ThingId>();
		host.serve(Updates, ({ thing }, self) => {
			const runtime = self.registry(ServerRuntime);
			const revision = self.writable(0);
			return {
				revision: self.derive([revision], ([n]) => n),
				prepare: async ({ provider }) => {
					const db = open(base ?? runtime.value.dataDir, thing);
					try {
						db.prepare(provider);
					} finally {
						db.close();
					}
					return null;
				},
				notify: async () => {
					revision.set(revision.value + 1);
					return null;
				},
				clear: async () => {
					destroy(base ?? runtime.value.dataDir, thing);
					return null;
				},
			};
		});
		thingServer(host, Calendar, {
			accepts: { 1: { methods: { list: { result: ({ setup: _setup, ...page }) => page } } } },
			making: async ({ thing, input }, ctx) => {
				const { provider } = input;
				if (provider && provider !== "local") await (await ctx.get(Updates, { thing })).prepare({ provider }, ctx);
			},
			deleted: async (thing, ctx) => {
				await (await ctx.get(Updates, { thing })).clear({}, ctx);
			},
			implement: (args) => {
				const { self, thing } = args;
				const runtime = self.registry(ServerRuntime);
				const database = self.open(
					async () => open(base ?? runtime.value.dataDir, thing),
					(db) => db.close(),
				);
				const updates = self.get(Updates, { thing });
				const auth = connection(args);
				async function change(
					source: string,
					ctx: Context,
					work: (account: Account | null) => Promise<Partial<typeof ok>>,
				) {
					if (busy.has(thing))
						return { ...ok, error: "This calendar is busy. Wait for the other change to finish." };
					busy.add(thing);
					try {
						const { account } = database.value.info(source);
						const result = await work(account);
						await updates.notify({}, ctx);
						return { ...ok, ...result };
					} catch (e) {
						return { ...ok, error: problem(e) };
					} finally {
						busy.delete(thing);
					}
				}
				async function retire(token: string, ctx: Context) {
					await (await ctx.get(Secrets, {})).remove({ thing, token }, ctx);
				}
				async function remote(account: Account, ctx: Context) {
					return provider(account.provider, await auth.access(account, ctx), ctx.abortSignal);
				}
				return {
					revision: () => updates.revision,
					accountStatus: async () => {
						const { source, setup, account } = database.value.info();
						return {
							source,
							setup,
							provider: account?.provider ?? "local",
							email: account?.email ?? "",
							total: database.value.count(),
						};
					},
					list: async (query) => database.value.list(query),
					exportEvents: async ({ id }) => {
						try {
							return { error: "", content: database.value.exportEvents(id) };
						} catch (e) {
							return { error: problem(e), content: "" };
						}
					},
					importEvents: ({ source, content, zone }, ctx) =>
						change(source, ctx, async () => ({ count: database.value.importEvents(content, zone) })),
					save: (input, ctx) =>
						change(input.source, ctx, async (account) => {
							const prev = input.id ? database.value.current(input.id, input.revision) : null;
							check(input.fields);
							if (account && input.fields.repeat !== "none")
								throw new CalendarError("Create a recurring series with your provider.");
							if (account && input.id && !prev?.remote) throw new CalendarError("Sync the calendar first.");
							const saved = account
								? await (await remote(account, ctx)).save(prev?.remote ?? null, input.fields)
								: null;
							return { id: database.value.save(input, saved) };
						}),
					remove: ({ source, id, revision }, ctx) =>
						change(source, ctx, async (account) => {
							const prev = database.value.current(id, revision);
							if (account && prev.remote) await (await remote(account, ctx)).remove(prev.remote);
							database.value.remove(id, revision);
							return {};
						}),
					chooseLocal: ({ source }, ctx) =>
						change(source, ctx, async () => {
							database.value.chooseLocal();
							return {};
						}),
					registrations: (_, ctx) => auth.registrations(ctx),
					startSignIn: async (input, ctx) => {
						if (!database.value.info().account && database.value.count())
							throw invalid("args", "Connect an empty calendar.");
						return auth.start(database.value.info().account, input, ctx);
					},
					finishSignIn: ({ source, attempt, ...range }, ctx) =>
						change(source, ctx, async (old) => {
							database.value.mayConnect();
							const window = bounds(range);
							const { account, access } = await auth.finish(old, attempt, ctx);
							try {
								const entries = await provider(account.provider, access, ctx.abortSignal).list(...window);
								database.value.replace(account, entries, range);
							} catch (e) {
								await retire(account.token, ctx);
								throw e;
							}
							if (old) await retire(old.token, ctx);
							return {};
						}),
					refresh: ({ source, ...range }, ctx) =>
						change(source, ctx, async (account) => {
							if (!account) throw new CalendarError("This is a local calendar.");
							const window = bounds(range);
							const entries = await (await remote(account, ctx)).list(...window);
							database.value.replace(account, entries, range);
							return { count: entries.length };
						}),
					disconnect: ({ source }, ctx) =>
						change(source, ctx, async (account) => {
							if (!account) throw new CalendarError("This is a local calendar.");
							await retire(account.token, ctx);
							database.value.disconnect();
							return {};
						}),
				};
			},
		});
	});
}
export default serverAt();
