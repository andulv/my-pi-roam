import {
	callerKeyOf,
	contribute,
	type FacetHost,
	invalid,
	method,
	obj,
	type PersonId,
	type PiRoamPrincipal,
	str,
	type ThingId,
	uuidv7,
} from "@earendil-works/pi-roam/v1";
import { flowOf } from "@earendil-works/pi-roam/v1/auth";
import { Gives, OneThing, ThingBlocks, thingServer } from "@earendil-works/pi-roam/v1/server";
import { type CredentialFlow, CredentialFlows, CredentialSignIns } from "@earendil-works/pi-roam/v1/server/auth";
import { Secrets, withSecret } from "@earendil-works/pi-roam/v1/server/secrets";
import {
	type Authorizer,
	type Backend,
	OutlookCalendar,
	OutlookContacts,
	type Pin,
	type Result,
} from "./contract.server.ts";
import { MicrosoftApp } from "./contract.ts";
import { messages } from "./messages.ts";
import * as ms from "./microsoft.ts";
import { mailPlugin } from "./plugin.ts";
import { MailError } from "./process.ts";
import type { Account } from "./sync.ts";
import { guid, secretProblem } from "./validation.ts";

type Ctx = Parameters<CredentialFlow["run"]>[2];
const columns = { id: str(), token: str() };
const Clients = mailPlugin.table("microsoft-apps", { version: 1, columns: { slot: str(), ...columns }, key: ["slot"] });
const Store = mailPlugin.local("microsoft-store", {
	version: 1,
	params: {},
	members: { client: obj(columns), keep: method(obj(columns)) },
});

const appFlow = flowOf(MicrosoftApp);
function checkSecret(value: string) {
	const issue = secretProblem(value);
	if (issue) throw new MailError(issue);
}
// The registration belongs to the seeded Global thing, not to any mailbox.
export async function clientNow(ctx: Ctx) {
	const { id, token } = (await ctx.get(Store, {})).client.value;
	if (!id) throw new MailError("Set up Microsoft Mail sign-in in Global settings first.");
	const thing = (await ctx.get(OneThing, { kind: MicrosoftApp.name })).thing.value;
	const secret = await withSecret(
		await ctx.get(Secrets, {}),
		{ thing, token },
		(bytes) => new TextDecoder().decode(bytes),
		ctx,
	);
	checkSecret(secret);
	return { id, secret };
}
export function serveMicrosoft(host: FacetHost<PiRoamPrincipal>) {
	host.serve(Store, (_params, self) => {
		const rows = self.table(Clients);
		const client = self.writable({ id: "", token: "" });
		self.open(
			async (ctx) => {
				const row = await self.tx((tx) => tx.get(rows, { slot: "one" }), ctx);
				if (row) client.set({ id: row.id, token: row.token });
			},
			() => {},
		);
		return {
			client: self.derive([client], ([value]) => value),
			keep: async (next, ctx) => {
				await self.tx(async (tx) => {
					tx.put(rows, { slot: "one", ...next });
				}, ctx);
				client.set(next);
				return null;
			},
		};
	});
	let saving = false;
	let revision = 0;
	const generation = uuidv7();
	for (const registry of [OutlookContacts, OutlookCalendar]) {
		host.serve(registry, { compose: (entries) => new Map(entries.map(({ plugin, value }) => [plugin, value])) });
	}
	contribute(host, mailPlugin.id("outlook-auth"), (self) => {
		const version = () => `${generation}:${revision}`;
		self.contribute(OutlookContacts, graphBackend("contacts", version));
		self.contribute(OutlookCalendar, graphBackend("calendar", version));
	});
	thingServer(host, MicrosoftApp, {
		implement: ({ thing, self, caller }) => {
			const store = self.get(Store, {});
			return {
				client: () => self.derive([store.client], ([{ id }]) => id),
				startCheck: async ({ id }, ctx) => {
					if (!guid.test(id)) throw invalid("args", "Enter the Application (client) ID from Microsoft Entra.");
					const auth = await ctx.get(CredentialSignIns, { person: personOf(caller) });
					return auth.start(
						{
							flow: appFlow,
							method: "oauth",
							thing,
							target: { key: "registration", value: { id, revision } },
							...(ctx.admittedOrigin === undefined ? {} : { browserOrigin: ctx.admittedOrigin }),
						},
						ctx,
					);
				},
				setClient: async ({ attempt, id, secret }, ctx) => {
					if (saving) {
						secret.fill(0);
						return { error: "Another administrator is saving the app. Try again." };
					}
					saving = true;
					try {
						const value = new TextDecoder().decode(secret);
						if (!guid.test(id))
							throw new MailError("Enter the application ID and client secret Value from Microsoft Entra.");
						checkSecret(value);
						const auth = await ctx.get(CredentialSignIns, { person: personOf(caller) });
						const signed = await auth.adopt({ attempt, flow: appFlow, thing }, ctx).catch(() => {
							throw new MailError("Verification expired or was already used. Verify the app again.");
						});
						const proof = signed.credential as { id: string; revision: number; approval: ms.Approval };
						if (proof.id !== id || proof.revision !== revision)
							throw new MailError("The application changed during verification. Review the ID and try again.");
						await ms.verifyApp(
							{ id, secret: value },
							proof.approval,
							ctx.abortSignal ?? new AbortController().signal,
						);
						const secrets = await ctx.get(Secrets, {});
						const before = store.client.value;
						if (before.id === id) await secrets.replace({ thing, token: before.token, value: secret }, ctx);
						else {
							const token = await secrets.put({ thing, value: secret }, ctx);
							try {
								await store.keep({ id, token }, ctx);
							} catch (e) {
								await secrets.remove({ thing, token }, ctx);
								throw e;
							}
						}
						revision++;
						if (before.id !== id && before.token) await secrets.remove({ thing, token: before.token }, ctx);
						return { error: "" };
					} catch (e) {
						return {
							error: e instanceof MailError ? e.message : "Could not store the application in Pi Secrets.",
						};
					} finally {
						secret.fill(0);
						saving = false;
					}
				},
			};
		},
	});
	const check: CredentialFlow = {
		flow: appFlow,
		methods: [{ method: "oauth", label: messages.message("signIn"), browser: true }],
		failures: "own",
		run: async (interaction, { thing, target }) => {
			if (!thing || !target) throw new MailError("Start verification from Microsoft Mail sign-in.");
			const { id, revision } = target as { id: string; revision: number };
			try {
				return { id, revision, approval: await ms.authorize(id, undefined, interaction) };
			} catch (e) {
				throw new MailError(
					e instanceof MailError ? e.message : "Microsoft verification could not finish. Try again.",
				);
			}
		},
	};
	contribute(host, mailPlugin.id("microsoft-flow"), (self) => self.contribute(CredentialFlows, [check]));
}
export async function clientId(ctx: Ctx) {
	return (await ctx.get(Store, {})).client.value.id;
}
function personOf(caller: { kind: string; person?: PersonId }) {
	if (caller.kind !== "person" || !caller.person) throw invalid("args", "Only a person can connect a mailbox.");
	return caller.person;
}
// The scheduler owns the per-mailbox lock. Rotate the refresh token in place before using the access token.
export async function renew(thing: ThingId, account: Account, signal: AbortSignal, ctx: Ctx) {
	const client = await clientNow(ctx);
	if (client.id !== account.microsoft?.client)
		throw new MailError("The Microsoft app changed. Reconnect the mailbox in Settings.");
	const secrets = await ctx.get(Secrets, {});
	const ref = { thing, token: account.token };
	return withSecret(
		secrets,
		ref,
		async (bytes) => {
			const refresh: string = JSON.parse(new TextDecoder().decode(bytes));
			const next = await ms.renew(client, refresh, signal, account.microsoft?.smtp ? "imapSmtp" : "imap");
			if (next.refresh !== refresh) {
				const value = Buffer.from(JSON.stringify(next.refresh));
				try {
					await secrets.replace({ ...ref, value }, ctx);
				} finally {
					value.fill(0);
				}
			}
			return next.access;
		},
		ctx,
	);
}

// Each registry selects a fixed Graph scope. The original person must still manage the consumer.
function graphBackend(resource: "contacts" | "calendar", revision: () => string): Backend {
	async function safely<T>(work: () => Promise<T>): Promise<Result<T>> {
		try {
			return { ok: true, value: await work() };
		} catch (error) {
			return {
				ok: false,
				message: error instanceof MailError ? error.message : "Microsoft sign-in is unavailable. Try again later.",
			};
		}
	}
	async function pin(by: Authorizer, ctx: Ctx): Promise<Pin> {
		const callerKey = callerKeyOf({ kind: "person", person: by.person });
		const answers = (await ctx.get(Gives, { workspace: by.workspace, callerKey })).answers.value;
		const consumer = answers[by.consumer];
		// A Contacts sign-in can precede Make. Only the actual book can renew a grant.
		const making = resource === "contacts" && by.consumer === `make:catherder.contacts.book:${by.workspace}`;
		const allowed = making
			? answers[by.workspace]?.makes?.some((kind) => kind === "catherder.contacts.book")
			: consumer?.ticks.includes("manage") &&
				!(await ctx.get(ThingBlocks, { thing: by.consumer, kind: consumer.kind })).judged.value.block;
		const app = (await ctx.get(OneThing, { kind: MicrosoftApp.name })).thing.value;
		if (!allowed || (await ctx.get(ThingBlocks, { thing: app, kind: MicrosoftApp.name })).judged.value.block)
			throw new MailError("Check Microsoft Mail sign-in and the connecting person’s permissions.");
		const client = await clientId(ctx);
		if (!client) throw new MailError("Set up Microsoft Mail sign-in in Global settings first.");
		return { binding: { by, client, purpose: `outlook-${resource}` }, revision: revision() };
	}
	async function pinned({ binding, revision: expected }: Pin, ctx: Ctx) {
		const current = await pin(binding.by, ctx);
		const client = await clientNow(ctx);
		if (binding.purpose !== current.binding.purpose || client.id !== binding.client || revision() !== expected)
			throw new MailError("Microsoft Mail sign-in changed. Try again.");
		return client;
	}
	return {
		pin: (by, ctx) => safely(() => pin(by, ctx)),
		signIn: (request, email, interaction, ctx) =>
			safely(async () => ms.grant(await pinned(request, ctx), email, interaction, resource)),
		renew: (request, refresh, ctx) =>
			safely(async () => {
				if (request.binding.by.consumer.startsWith("make:"))
					throw new MailError("Finish creating the address book first.");
				return ms.renew(
					await pinned(request, ctx),
					refresh,
					ctx.abortSignal ?? new AbortController().signal,
					resource,
				);
			}),
	};
}
