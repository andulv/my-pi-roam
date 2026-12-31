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
import { NEXT_PATH, RedirectEdit, Registration } from "./contract.ts";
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
	version: 2,
	params: {},
	members: {
		entries: map(Entry),
		save: method(obj({ thing: ThingId, entry: Entry }), obj({ error: str(), retire: str() })),
		setRedirects: method(obj({ thing: ThingId, ...RedirectEdit }), obj({ error: str() })),
		remove: method(obj({ thing: ThingId })),
	},
});
// Only exact, canonical addresses for the paths Pi actually handles. A redirect never admits an HTTP host.
function validRedirect(uri: string, marked: boolean) {
	const url = URL.parse(uri);
	if (!url || !url.hostname || url.hostname.includes("*")) return false;
	const { origin, protocol, hostname, port } = url;
	const loopback = protocol === "http:" && (hostname === "localhost" || hostname === "127.0.0.1") && !!port;
	return (
		(protocol === "https:" || loopback) &&
		(uri === origin + OAUTH_CALLBACK_PATH || (!marked && uri === origin + NEXT_PATH))
	);
}

function same(a: readonly string[], b: readonly string[]) {
	return a.length === b.length && a.every((uri, i) => uri === b[i]);
}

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
			setRedirects: async ({ thing, before, redirects }, ctx) => {
				let error = "";
				// Read and modify the current document in one transaction. Never copy a vault pointer from a stale hold.
				await clients.change(({ entries }) => {
					const entry = entries[thing];
					if (!entry?.web) error = "Import a Web application client first.";
					else if (!same(entry.redirects, before)) error = "Redirects changed. Cancel and reopen the editor.";
					else if (
						!redirects.some((uri) => uri.endsWith(OAUTH_CALLBACK_PATH)) ||
						redirects.some((uri) => !validRedirect(uri, entry.agentMarked))
					)
						error =
							"Enter exact Pi redirect URIs, including at least one sign-in callback. Use HTTPS or HTTP loopback with a port.";
					else if (new Set(redirects).size !== redirects.length) error = "Remove duplicate addresses.";
					else if (!same(entry.redirects, redirects)) {
						entry.redirects = [...redirects];
						entry.revision = uuidv7();
					}
				}, ctx);
				return { error };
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
				setRedirects: ({ before, redirects }, ctx) => store.setRedirects({ thing, before, redirects }, ctx),
				setClient: async ({ file, agentMarked }, ctx) => {
					try {
						const { id: clientId, secret, web, redirects: uris } = readClient(new TextDecoder().decode(file));
						// Don't publish unrelated redirect addresses (or query parameters) from the import.
						const redirects = [...new Set(uris.filter((uri) => validRedirect(uri, agentMarked)))];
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
