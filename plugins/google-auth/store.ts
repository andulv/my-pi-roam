import {
	arr,
	bool,
	type FacetHost,
	map,
	method,
	obj,
	type PiRoamPrincipal,
	type Static,
	str,
	ThingId,
	uuidv7,
} from "@earendil-works/pi-roam/v1";
import { thingServer } from "@earendil-works/pi-roam/v1/server";
import { OAUTH_CALLBACK_PATH } from "@earendil-works/pi-roam/v1/server/auth";
import { Secrets } from "@earendil-works/pi-roam/v1/server/secrets";
import { NEXT_PATH, Registration } from "./contract.ts";
import { GoogleProblem, readClient } from "./oauth.ts";
import { authPlugin } from "./plugin.ts";

// One transactional index so conflicting declarations of the same client cannot race across workspaces.
// Only the write-only secret is in Pi Secrets. The revision is independent of its vault reference.
const Entry = obj({
	clientId: str(),
	web: bool(),
	redirects: arr(str()),
	agentMarked: bool(),
	token: str(),
	revision: str(),
});
export type Entry = Static<typeof Entry>;
const Clients = authPlugin.document("clients", {
	version: 1,
	persist: true,
	schema: obj({ entries: map(Entry) }),
	initial: () => ({ entries: {} }),
	checkpointWhen: () => true,
});
export const Store = authPlugin.local("store", {
	version: 1,
	params: {},
	members: {
		entries: map(Entry),
		save: method(obj({ thing: ThingId, entry: Entry }), obj({ error: str(), retire: str() })),
		remove: method(obj({ thing: ThingId })),
	},
});
export function serveStore(host: FacetHost<PiRoamPrincipal>) {
	host.serve(Store, (_params, self) => {
		const clients = self.document(Clients);
		return {
			entries: self.derive([clients], ([{ entries }]) => entries),
			save: async ({ thing, entry }, ctx) => {
				let error = "",
					retire = entry.token;
				await clients.change(({ entries }) => {
					const old = entries[thing];
					if (
						old &&
						(old.clientId !== entry.clientId || old.agentMarked !== entry.agentMarked || old.web !== entry.web)
					) {
						error = "Make a new registration for a different client, application type or agent setting.";
						return;
					}
					if (
						Object.values(entries).some(
							(e) => e.clientId === entry.clientId && e.agentMarked !== entry.agentMarked,
						)
					) {
						error = "Use different Google client IDs for people and AI agents.";
						return;
					}
					retire = old?.token ?? "";
					entries[thing] = entry;
				}, ctx);
				return { error, retire };
			},
			remove: async ({ thing }, ctx) => {
				await clients.change(({ entries }) => {
					delete entries[thing];
				}, ctx);
				return null;
			},
		};
	});
	thingServer(host, Registration, {
		deleted: async (thing, ctx) => {
			await (await ctx.get(Store, {})).remove({ thing }, ctx);
		},
		implement: ({ self, thing }) => {
			const store = self.get(Store, {});
			return {
				clientId: () => self.derive([store.entries], ([entries]) => entries[thing]?.clientId ?? ""),
				web: () => self.derive([store.entries], ([entries]) => entries[thing]?.web ?? false),
				agentMarked: () => self.derive([store.entries], ([entries]) => entries[thing]?.agentMarked ?? false),
				redirects: () => self.derive([store.entries], ([entries]) => entries[thing]?.redirects ?? []),
				setClient: async ({ file, agentMarked }, ctx) => {
					try {
						const { id: clientId, secret, web, redirects: uris } = readClient(new TextDecoder().decode(file));
						// Don't publish unrelated redirect addresses (or query parameters) from the import.
						const redirects = uris.filter((uri) => {
							const { origin } = new URL(uri);
							return uri === origin + OAUTH_CALLBACK_PATH || uri === origin + NEXT_PATH;
						});
						const secrets = await ctx.get(Secrets, {});
						const value = new TextEncoder().encode(secret);
						try {
							const token = await secrets.put({ thing, value }, ctx);
							const { error, retire } = await store.save(
								{
									thing,
									entry: { clientId, web, redirects: [...redirects], agentMarked, token, revision: uuidv7() },
								},
								ctx,
							);
							if (retire) await secrets.remove({ thing, token: retire }, ctx);
							return { error };
						} finally {
							value.fill(0);
						}
					} catch (e) {
						return {
							error:
								e instanceof GoogleProblem
									? e.message
									: "Could not save the Google client. Check Pi Secrets and try again.",
						};
					} finally {
						file.fill(0);
					}
				},
			};
		},
	});
}
