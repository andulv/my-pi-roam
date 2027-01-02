import {
	bool,
	type Context,
	contribute,
	defineFacet,
	invalid,
	map,
	method,
	obj,
	type Reference,
	type Static,
	str,
	ThingId,
	until,
	uuidv7,
} from "@earendil-works/pi-roam/v1";
import { effectsOpen, Gives, ServerRuntime, ThingBlocks, thingServer } from "@earendil-works/pi-roam/v1/server";
import { Secrets, withSecret } from "@earendil-works/pi-roam/v1/server/secrets";
import { executable, parse, start } from "./client.ts";
import { type Forward, Forwards } from "./contract.server.ts";
import { Config, Connection, Current, messages, Save, State, validServer } from "./contract.ts";
import { chisel } from "./plugin.ts";

// Pairings by Thing id, so Pi can resume them before anyone opens Settings. No names or placement here.
const Link = obj({ config: Config, token: str(), revision: str() });
const Pairings = chisel.document("connections", {
	version: 1,
	schema: obj({ entries: map(Link) }),
	initial: () => ({ entries: {} }),
	persist: true,
	checkpointWhen: () => true,
});
const Store = chisel.local("store", {
	version: 1,
	params: {},
	members: {
		entries: map(Link),
		save: method(obj({ thing: ThingId, input: Save })),
		forget: method(obj({ thing: ThingId, deleted: bool() })),
	},
});
const Client = chisel.local("forward", {
	version: 1,
	params: { thing: ThingId },
	members: { config: Current, status: State },
});
export default defineFacet((host) => {
	host.serve(Store, (_, self) => {
		const doc = self.document(Pairings);
		const vault = self.get(Secrets, {});
		const lock = chisel.id("pair");
		return {
			entries: self.derive([doc], ([d]) => d.entries),
			save: ({ thing, input: { config, code } }, ctx) =>
				navigator.locks.request(lock, async () => {
					const entries = doc.value.entries;
					const link = entries[thing];
					if (
						!validServer(config.server) ||
						(link ? link.config.server !== config.server || code !== "" : !parse(code))
					)
						throw invalid("args", "Invalid Chisel pairing", { message: messages.message("invalid") });
					if (Object.entries(entries).some(([id, r]) => id !== thing && r.config.local === config.local))
						throw invalid("args", "Local port already in use", { message: messages.message("busy") });
					if (!(await executable()))
						throw invalid("args", "Chisel not installed", { message: messages.message("missing") });
					const value = new TextEncoder().encode(code);
					try {
						const token = link?.token ?? (await vault.put({ thing, value }, ctx));
						await doc.change((d) => {
							d.entries[thing] = { config, token, revision: uuidv7() };
						}, ctx);
						await vault.keepOnly({ thing, tokens: [token] }, ctx);
					} finally {
						value.fill(0);
					}
					return null;
				}),
			forget: ({ thing, deleted }, ctx) =>
				navigator.locks.request(lock, async () => {
					await doc.change((d) => {
						delete d.entries[thing];
					}, ctx);
					if (!deleted) await vault.keepOnly({ thing, tokens: [] }, ctx);
					return null;
				}),
		};
	});
	// Pi runs one local object per Thing, shared by its background hold and any open settings pages.
	host.serve(Client, ({ thing }, self) => {
		const vault = self.get(Secrets, {});
		const entries = self.get(Store, {}).entries;
		const allowed = self.get(ThingBlocks, { thing, kind: Connection.name }).judged;
		const enabled = effectsOpen(self, Connection.name);
		const wanted = self.derive([entries, allowed, enabled], ([all, gate, on]) =>
			on && !gate.block ? (all[thing] ?? null) : null,
		);
		const status = self.writable<{ revision: string; state: State } | null>(null);
		async function run(link: Static<typeof Link>, signal: AbortSignal, ctx: Context) {
			const report = (s: State) => {
				if (!signal.aborted) status.set({ revision: link.revision, state: s });
			};
			report("starting");
			try {
				const file = await executable();
				if (!file) return report("missing");
				const running = await withSecret(
					vault,
					{ thing, token: link.token },
					(bytes) => start(file, link.config, new TextDecoder().decode(bytes), signal, report),
					ctx,
				);
				await running.done;
			} catch {
				report("locked");
			}
		}
		self.onLive(async (ctx) => {
			for (;;) {
				const current = wanted.value;
				const stop = new AbortController();
				if (!current) status.set(null);
				const running = current ? run(current, stop.signal, ctx) : undefined;
				try {
					await until(wanted, (next) => next?.revision !== current?.revision, ctx);
				} catch {
					return;
				} finally {
					stop.abort();
					await running;
				}
			}
		});
		return {
			config: self.derive([wanted], ([link]) => link?.config ?? null),
			status: self.derive(
				[wanted, status],
				([link, s]): State => (!link ? "idle" : link.revision === s?.revision ? s.state : "starting"),
			),
		};
	});
	host.serve(Forwards, { compose: (entries) => new Map(entries.map(({ plugin, value }) => [plugin, value])) });
	contribute(host, chisel.id("background"), (self) => {
		const { entries } = self.get(Store, {});
		const runtime = self.registry(ServerRuntime);
		// Pin each paired client until it is forgotten, deleted or this plugin stops.
		self.onLive(async (ctx) => {
			const held = new Map<ThingId, Reference<typeof Client>>();
			try {
				for (;;) {
					const all = entries.value;
					for (const [thing, ref] of held)
						if (!all[thing]) {
							ref.release();
							held.delete(thing);
						}
					for (const thing of Object.keys(all) as ThingId[])
						if (!held.has(thing)) held.set(thing, runtime.value.host.hold(Client, { thing }, ctx));
					await until(entries, (next) => next !== all, ctx);
				}
			} finally {
				for (const ref of held.values()) ref.release();
			}
		});
		self.contribute(Forwards, {
			async list(by, ctx, only) {
				const { answers } = await ctx.get(Gives, by);
				const result: Forward[] = [];
				for (const [id, answer] of Object.entries(answers.value)) {
					if (
						(only !== undefined && only !== id) ||
						answer.kind !== Connection.name ||
						!answer.ticks.includes("use")
					)
						continue;
					const thing = id as ThingId;
					const client = await ctx.get(Client, { thing });
					const config = client.config.value;
					if (config)
						result.push({
							id: thing,
							name: answer.name,
							port: config.local,
							online: client.status.value === "online",
						});
				}
				return result.sort((a, b) => a.name.localeCompare(b.name));
			},
		});
	});
	thingServer(host, Connection, {
		implement: ({ self, thing }) => {
			const client = self.get(Client, { thing });
			const store = self.get(Store, {});
			return {
				status: () => client.status,
				config: () => client.config,
				save: (input, ctx) => store.save({ thing, input }, ctx),
				disconnect: (ctx) => store.forget({ thing, deleted: false }, ctx),
			};
		},
		deleted: async (thing, ctx) => {
			await (await ctx.get(Store, {})).forget({ thing, deleted: true }, ctx);
		},
	});
});
