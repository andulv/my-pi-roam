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
	union,
	until,
} from "@earendil-works/pi-roam/v1";
import { effectsOpen, OneThing, thingServer } from "@earendil-works/pi-roam/v1/server";
import { Secrets, withSecret } from "@earendil-works/pi-roam/v1/server/secrets";
import { executable, parse, start } from "./client.ts";
import { Forwards } from "./contract.server.ts";
import { Config, Current, messages, Save, Settings, State, validForwards, validServer } from "./contract.ts";
import { chisel } from "./plugin.ts";

const Link = obj({ config: Config, token: str() });
const Saved = chisel.document("settings", {
	version: 1,
	schema: obj({ link: union([Link, nul()]) }),
	initial: () => ({ link: null }),
	persist: true,
	checkpointWhen: () => true,
});
const Client = chisel.local("client", {
	version: 1,
	params: {},
	members: { config: Current, status: State, save: method(Save), disconnect: method() },
});
export default defineFacet((host) => {
	host.serve(Client, (_, self) => {
		const doc = self.document(Saved);
		const vault = self.get(Secrets, {});
		const seed = self.get(OneThing, { kind: Settings.name }).thing;
		const enabled = effectsOpen(self, Settings.name);
		const wanted = self.derive([doc, enabled, seed], ([d, on, thing]) => (on && thing ? d.link : null));
		const status = self.writable<{ link: Static<typeof Link>; state: State } | null>(null);
		const lock = chisel.id("pair");
		async function run(link: Static<typeof Link>, signal: AbortSignal, ctx: Context) {
			const report = (s: State) => {
				if (!signal.aborted) status.set({ link, state: s });
			};
			report("starting");
			try {
				const file = await executable();
				if (!file) return report("missing");
				const running = await withSecret(
					vault,
					{ thing: seed.value, token: link.token },
					(bytes) => start(file, link.config, new TextDecoder().decode(bytes), signal, report),
					ctx,
				);
				await running.done;
			} catch {
				report("locked");
			}
		}
		// One process for all forwards. Release its ports before starting a new configuration.
		self.onLive(async (ctx) => {
			for (;;) {
				const current = wanted.value;
				const stop = new AbortController();
				if (!current) status.set(null);
				const running = current ? run(current, stop.signal, ctx) : undefined;
				try {
					await until(wanted, (next) => next !== current, ctx);
				} catch {
					return;
				} finally {
					stop.abort();
					await running;
				}
			}
		});
		return {
			config: self.derive([doc], ([d]) => d.link?.config ?? null),
			// Never advertise a new port as online while the previous client is stopping.
			status: self.derive(
				[wanted, status],
				([link, s]): State => (!link ? "idle" : s?.link === link ? s.state : "starting"),
			),
			save: ({ config, code }, ctx) =>
				navigator.locks.request(lock, async () => {
					const thing = seed.value;
					const link = doc.value.link;
					if (
						!thing ||
						!validServer(config.server) ||
						(link ? link.config.server !== config.server || code !== "" : !parse(code))
					)
						throw invalid("args", "Invalid Chisel pairing", { message: messages.message("invalid") });
					if (!validForwards(config.forwards))
						throw invalid("args", "Invalid forwards", { message: messages.message("badForward") });
					if (!(await executable()))
						throw invalid("args", "Chisel not installed", { message: messages.message("missing") });
					const value = new TextEncoder().encode(code);
					try {
						const token = link?.token ?? (await vault.put({ thing, value }, ctx));
						await doc.change((d) => {
							d.link = { config, token };
						}, ctx);
						await vault.keepOnly({ thing, tokens: [token] }, ctx);
					} finally {
						value.fill(0);
					}
					return null;
				}),
			disconnect: (ctx) =>
				navigator.locks.request(lock, async () => {
					await doc.change((d) => {
						d.link = null;
					}, ctx);
					await vault.keepOnly({ thing: seed.value, tokens: [] }, ctx);
					return null;
				}),
		};
	});
	host.serve(Forwards, { compose: (entries) => new Map(entries.map(({ plugin, value }) => [plugin, value])) });
	contribute(host, chisel.id("background"), (self) => {
		const { config, status } = self.get(Client, {});
		self.contribute(Forwards, {
			list: () => config.value?.forwards.map(({ name }) => ({ name, online: status.value === "online" })) ?? [],
			resolve: (name) => {
				const row = config.value?.forwards.find((r) => r.name === name);
				return row && { port: row.local, online: status.value === "online" };
			},
		});
	});
	thingServer(host, Settings, {
		implement: ({ self }) => {
			const client = self.get(Client, {});
			return {
				status: () => client.status,
				config: () => client.config,
				save: (args, ctx) => client.save(args, ctx),
				disconnect: (ctx) => client.disconnect(ctx),
			};
		},
	});
});
