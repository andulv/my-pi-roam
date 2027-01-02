import {
	contribute,
	type FacetHost,
	invalid,
	map,
	method,
	obj,
	type PiRoamPrincipal,
	str,
	ThingId,
	uuidv7,
} from "@earendil-works/pi-roam/v1";
import { flowOf } from "@earendil-works/pi-roam/v1/auth";
import { thingServer } from "@earendil-works/pi-roam/v1/server";
import { CredentialFlows, CredentialSignIns } from "@earendil-works/pi-roam/v1/server/auth";
import { Secrets } from "@earendil-works/pi-roam/v1/server/secrets";
import { Registration } from "./contract.ts";
import { messages } from "./messages.ts";
import { type Approval, authorize, MicrosoftProblem, verifyApp } from "./oauth.ts";
import { authPlugin } from "./plugin.ts";
import { guid, secretProblem } from "./validation.ts";

// Public settings only expose clientId. The vault token belongs to this registration, not to a consumer.
const Entry = obj({ clientId: str(), token: str(), revision: str() });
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
		save: method(obj({ thing: ThingId, before: str(), entry: Entry }), obj({ error: str(), retire: str() })),
		remove: method(obj({ thing: ThingId })),
	},
});
const flow = flowOf(Registration);
const changed = "The Microsoft registration changed. Verify again.";
type Target = { id: string; revision: string };
export function serveStore(host: FacetHost<PiRoamPrincipal>) {
	host.serve(Store, (_params, self) => {
		const clients = self.document(Clients);
		return {
			entries: self.derive([clients], ([{ entries }]) => entries),
			save: async ({ thing, before, entry }, ctx) => {
				let retire = entry.token,
					error = "";
				await clients.change(({ entries }) => {
					const old = entries[thing];
					if ((old?.revision ?? "") !== before || (old && old.clientId !== entry.clientId)) {
						error = changed;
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
		implement: ({ self, thing, caller }) => {
			const store = self.get(Store, {});
			function person() {
				if (caller.kind !== "person") throw invalid("args", "Only a person can configure a registration.");
				return caller.person;
			}
			return {
				clientId: () => self.derive([store.entries], ([entries]) => entries[thing]?.clientId ?? ""),
				startCheck: async ({ id }, ctx) => {
					if (!guid.test(id)) throw invalid("args", "Enter the Application (client) ID from Microsoft Entra.");
					const old = store.entries.value[thing];
					if (old && old.clientId !== id)
						throw invalid("args", "Make a new registration for a different application ID.");
					const auth = await ctx.get(CredentialSignIns, { person: person() });
					return auth.start(
						{
							flow,
							method: "oauth",
							thing,
							target: { key: "registration", value: { id, revision: old?.revision ?? "" } },
							...(ctx.admittedOrigin === undefined ? {} : { browserOrigin: ctx.admittedOrigin }),
						},
						ctx,
					);
				},
				setClient: async ({ attempt, id, secret }, ctx) => {
					try {
						const value = new TextDecoder().decode(secret);
						const problem = secretProblem(value);
						if (problem) throw new MicrosoftProblem(problem);
						const auth = await ctx.get(CredentialSignIns, { person: person() });
						const signed = await auth.adopt({ attempt, flow, thing }, ctx).catch(() => {
							throw new MicrosoftProblem("Verification expired or was already used. Verify the app again.");
						});
						const proof = signed.credential as Target & { approval: Approval };
						if (proof.id !== id || proof.revision !== (store.entries.value[thing]?.revision ?? ""))
							throw new MicrosoftProblem(changed);
						await verifyApp(
							{ id, secret: value },
							proof.approval,
							ctx.abortSignal ?? new AbortController().signal,
						);
						const secrets = await ctx.get(Secrets, {});
						const token = await secrets.put({ thing, value: secret }, ctx);
						const { error, retire } = await store.save(
							{ thing, before: proof.revision, entry: { clientId: id, token, revision: uuidv7() } },
							ctx,
						);
						if (retire) await secrets.remove({ thing, token: retire }, ctx);
						return { error };
					} catch (e) {
						return {
							error:
								e instanceof MicrosoftProblem
									? e.message
									: "Could not save the Microsoft client. Check Pi Secrets and try again.",
						};
					} finally {
						secret.fill(0);
					}
				},
			};
		},
	});
	// Verify the administrator's client secret with OpenID only, not a grant for a user's account.
	contribute(host, authPlugin.id("verify"), (self) =>
		self.contribute(CredentialFlows, [
			{
				flow,
				methods: [{ method: "oauth", label: messages.message("signIn"), browser: true }],
				failures: "own",
				run: async (interaction, { thing, target }) => {
					if (!thing || !target)
						throw new MicrosoftProblem("Start verification from a Microsoft app registration.");
					const { id, revision } = target as Target;
					try {
						return { id, revision, approval: await authorize(id, undefined, interaction) };
					} catch (e) {
						throw e instanceof MicrosoftProblem
							? e
							: new MicrosoftProblem("Microsoft verification could not finish. Try again.");
					}
				},
			},
		]),
	);
}
