import {
	contribute,
	type FacetHost,
	invalid,
	method,
	obj,
	type PersonId,
	type PiRoamPrincipal,
	str,
	type ThingId,
} from "@earendil-works/pi-roam/v1";
import { type AttemptId, flowOf } from "@earendil-works/pi-roam/v1/auth";
import { OneThing, thingServer } from "@earendil-works/pi-roam/v1/server";
import {
	type CredentialFlow,
	CredentialFlows,
	CredentialSignIns,
	saveSignInCredential,
} from "@earendil-works/pi-roam/v1/server/auth";
import { Secrets, withSecret } from "@earendil-works/pi-roam/v1/server/secrets";
import { Mailbox, MicrosoftApp } from "./contract.ts";
import { messages } from "./messages.ts";
import * as ms from "./microsoft.ts";
import { mailPlugin } from "./plugin.ts";
import { MailError } from "./process.ts";
import { type Account, syncConfig } from "./sync.ts";

const flow = flowOf(Mailbox);
type Ctx = Parameters<CredentialFlow["run"]>[2];
const columns = { id: str(), token: str() };
const Clients = mailPlugin.table("microsoft-apps", { version: 1, columns: { slot: str(), ...columns }, key: ["slot"] });
const Store = mailPlugin.local("microsoft-store", {
	version: 1,
	params: {},
	members: { client: obj(columns), keep: method(obj(columns)) },
});

// The registration belongs to the seeded Global thing, not to any mailbox.
async function clientNow(ctx: Ctx) {
	const { id, token } = (await ctx.get(Store, {})).client.value;
	if (!id) throw new MailError("Set up Microsoft Mail sign-in in Global settings first.");
	const thing = (await ctx.get(OneThing, { kind: MicrosoftApp.name })).thing.value;
	const secret = await withSecret(
		await ctx.get(Secrets, {}),
		{ thing, token },
		(bytes) => new TextDecoder().decode(bytes),
		ctx,
	);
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
	thingServer(host, MicrosoftApp, {
		implement: ({ thing, self }) => {
			const store = self.get(Store, {});
			return {
				client: () => self.derive([store.client], ([{ id }]) => id),
				setClient: async ({ id, secret }, ctx) => {
					if (saving) return { error: "Another administrator is saving the app. Try again." };
					saving = true;
					try {
						if (!ms.guid.test(id) || !secret.length || /\s/.test(new TextDecoder().decode(secret)))
							throw new MailError("Enter the application ID and client secret Value from Microsoft Entra.");
						const secrets = await ctx.get(Secrets, {});
						const before = store.client.value;
						if (before.id === id) await secrets.replace({ thing, token: before.token, value: secret }, ctx);
						else {
							const token = await secrets.put({ thing, value: secret }, ctx);
							await store.keep({ id, token }, ctx);
							if (before.token) await secrets.remove({ thing, token: before.token }, ctx);
						}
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
	const signIn: CredentialFlow = {
		flow,
		methods: [{ method: "oauth", label: messages.message("signIn"), browser: true }],
		failures: "own",
		run: async (interaction, { thing, target }, ctx) => {
			try {
				if (!thing || !target) throw new MailError("Start Microsoft sign-in from a mailbox.");
				return await ms.signIn(await clientNow(ctx), target as ms.Target, interaction);
			} catch (e) {
				throw new MailError(e instanceof MailError ? e.message : "Microsoft sign-in could not finish. Try again.");
			}
		},
	};
	contribute(host, mailPlugin.id("microsoft-flow"), (self) => self.contribute(CredentialFlows, [signIn]));
}
export async function clientId(ctx: Ctx) {
	return (await ctx.get(Store, {})).client.value.id;
}
function personOf(caller: { kind: string; person?: PersonId }) {
	if (caller.kind !== "person" || !caller.person) throw invalid("args", "Only a person can connect a mailbox.");
	return caller.person;
}
export function connection(thing: ThingId, caller: { kind: string; person?: PersonId }) {
	return {
		start: async (
			old: Account | null,
			{ method, user, email, minutes }: { method: string; user: string; email?: string; minutes: number },
			ctx: Ctx,
		) => {
			if (method !== "oauth" || !/^[^\s@"\\]+@[^\s@"\\]+$/.test(user) || (email && !/^[^\s@]+@[^\s@]+$/.test(email)))
				throw invalid("args", "Enter your Microsoft email address.");
			if (old && (!old.microsoft || old.user !== user))
				throw invalid("args", "Use a new Mailbox for another account.");
			const signIns = await ctx.get(CredentialSignIns, { person: personOf(caller) });
			const { admittedOrigin } = ctx;
			return signIns.start(
				{
					flow,
					method,
					thing,
					target: { key: "microsoft", value: { user, email: email ?? "", minutes } },
					...(admittedOrigin === undefined ? {} : { browserOrigin: admittedOrigin }),
				},
				ctx,
			);
		},
		finish: async (old: Account | null, attempt: AttemptId, ctx: Ctx) => {
			const current = await clientId(ctx);
			const { token, metadata } = await saveSignInCredential(
				{ person: personOf(caller), attempt, flow, thing, binding: "thing" },
				(credential) => {
					const { client, identity, target, refresh, access } = credential as ms.Grant;
					if (client !== current) throw new MailError("Microsoft app changed. Sign in again.");
					if (old && (old.microsoft?.identity !== identity || old.user !== target.user))
						throw new MailError("This mailbox belongs to a different account. Use a new Mailbox.");
					const fields = { ...target, host: "outlook.office365.com", port: 993, microsoft: { client, identity } };
					syncConfig(fields);
					return { value: refresh, metadata: { access, fields } };
				},
				ctx,
			);
			return { config: { ...metadata.fields, token }, access: metadata.access };
		},
	};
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
			const next = await ms.renew(client, refresh, signal);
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
