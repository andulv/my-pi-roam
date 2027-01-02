import {
	type Context,
	contribute,
	defineFacet,
	invalid,
	method,
	nul,
	obj,
	type Static,
	str,
	ThingId,
	union,
	until,
} from "@earendil-works/pi-roam/v1";
import { effectsOpen, Things, thingServer } from "@earendil-works/pi-roam/v1/server";
import { Secrets, withSecret } from "@earendil-works/pi-roam/v1/server/secrets";
import { executable, parse, start } from "./client.ts";
import { messages, Pairing, State, Tunnel } from "./contract.ts";
import { chisel } from "./plugin.ts";

// One loopback port per Pi. The private controller outlives pages and holds only a vault reference.
const Link = union([obj({ thing: ThingId, token: str() }), nul()]);
const Saved = chisel.document("pairing", {
	version: 1,
	schema: obj({ link: Link }),
	initial: () => ({ link: null }),
	persist: true,
	checkpointWhen: () => true,
});
const Controller = chisel.local("controller", {
	version: 1,
	params: {},
	members: {
		owner: union([ThingId, nul()]),
		status: State,
		connect: method(obj({ thing: ThingId, code: Pairing })),
		forget: method(obj({ thing: ThingId })),
	},
});
export default defineFacet((host) => {
	host.serve(Controller, (_, self) => {
		const doc = self.document(Saved);
		const vault = self.get(Secrets, {});
		const things = self.get(Things, {});
		const enabled = effectsOpen(self, Tunnel.name);
		const status = self.writable<State>("starting");
		const owner = self.derive([doc], ([d]) => d.link?.thing ?? null);
		const wanted = self.derive([doc, enabled], ([d, on]) => (on ? d.link : null));
		const lock = chisel.id("pair");
		async function run(link: NonNullable<Static<typeof Link>>, signal: AbortSignal, ctx: Context) {
			const report = (state: State) => {
				if (!signal.aborted) status.set(state);
			};
			report("starting");
			try {
				if ((await things.kindOf({ thing: link.thing }, ctx)) !== Tunnel.name || signal.aborted) return;
				const file = await executable();
				if (!file) return report("missing");
				const running = await withSecret(
					vault,
					link,
					(bytes) => start(file, new TextDecoder().decode(bytes), signal, report),
					ctx,
				);
				await running.done;
			} catch {
				report("locked");
			}
		}
		self.onLive(async (ctx) => {
			let current = wanted.value;
			for (;;) {
				const stop = new AbortController();
				const seen = current;
				const running = current ? run(current, stop.signal, ctx) : undefined;
				try {
					current = await until(wanted, (next) => next?.token !== seen?.token, ctx);
				} catch {
					return;
				} finally {
					stop.abort();
					await running;
				}
			}
		});
		return {
			owner,
			status: self.derive([status], ([s]) => s),
			connect: ({ thing, code }, ctx) =>
				navigator.locks.request(lock, async () => {
					if (doc.value.link)
						throw invalid("args", "Chisel already paired", { message: messages.message("busy") });
					if (!parse(code)) throw invalid("args", "Invalid Chisel code", { message: messages.message("invalid") });
					if (!(await executable()))
						throw invalid("args", "Chisel not installed", { message: messages.message("missing") });
					const value = new TextEncoder().encode(code);
					try {
						const token = await vault.put({ thing, value }, ctx);
						await doc.change((d) => {
							d.link = { thing, token };
						}, ctx);
						await vault.keepOnly({ thing, tokens: [token] }, ctx);
					} finally {
						value.fill(0);
					}
					return null;
				}),
			forget: ({ thing }, ctx) =>
				navigator.locks.request(lock, async () => {
					if (doc.value.link?.thing === thing) {
						await doc.change((d) => {
							d.link = null;
						}, ctx);
						await vault.keepOnly({ thing, tokens: [] }, ctx);
					}
					return null;
				}),
		};
	});
	contribute(host, chisel.id("background"), (self) => void self.get(Controller, {}));
	thingServer(host, Tunnel, {
		implement: ({ self, thing }) => {
			const controller = self.get(Controller, {});
			return {
				status: () =>
					self.derive(
						[controller.owner, controller.status],
						([owner, state]): State => (!owner ? "idle" : owner !== thing ? "busy" : state),
					),
				connect: ({ code }, ctx) => controller.connect({ thing, code }, ctx),
				disconnect: (ctx) => controller.forget({ thing }, ctx),
			};
		},
		deleted: async (thing, ctx) => {
			await (await ctx.get(Controller, {})).forget({ thing }, ctx);
		},
	});
});
