// pi.auth has one flow per Thing kind. Both mailbox methods share its person/thing-bound,
// single-use adoption; the Microsoft *registration* check remains a separate flow.
import { contribute, type FacetHost, invalid, type PiRoamPrincipal } from "@earendil-works/pi-roam/v1";
import { type AttemptId, flowOf } from "@earendil-works/pi-roam/v1/auth";
import type { ThingImplementArgs } from "@earendil-works/pi-roam/v1/server";
import { CredentialFlows, CredentialSignIns, saveSignInCredential } from "@earendil-works/pi-roam/v1/server/auth";
import { Secrets } from "@earendil-works/pi-roam/v1/server/secrets";
import { type Context, googleOAuth } from "catherder-google-auth/server";
import { Mailbox } from "./contract.ts";
import * as gmail from "./gmail.ts";
import { messages } from "./messages.ts";
import * as ms from "./microsoft.ts";
import { clientId, clientNow } from "./microsoft-server.ts";
import { mailPlugin } from "./plugin.ts";
import { MailError } from "./process.ts";
import { type Account, syncConfig } from "./sync.ts";

const flow = flowOf(Mailbox);
export function serveMailAuth(host: FacetHost<PiRoamPrincipal>) {
	contribute(host, mailPlugin.id("mailbox-flow"), (self) => {
		const current = googleOAuth(self);
		self.contribute(CredentialFlows, [
			{
				flow,
				methods: [
					{ method: "oauth", label: messages.message("signIn"), browser: true },
					{ method: "google", label: messages.message("google"), browser: true },
				],
				failures: "own",
				run: async (
					interaction,
					{ method, thing, target },
					ctx,
				): Promise<{ google: gmail.Signed } | { microsoft: ms.Grant }> => {
					try {
						if (!thing || !target) throw new MailError("Start sign-in from a mailbox.");
						if (method === "google")
							return { google: await gmail.signIn(thing, current, target as gmail.Target, interaction, ctx) };
						if (method !== "oauth") throw new MailError("Choose a sign-in method.");
						return { microsoft: await ms.signIn(await clientNow(ctx), target as ms.Target, interaction) };
					} catch (e) {
						throw new MailError(
							e instanceof MailError ? e.message : "Mailbox sign-in could not finish. Try again.",
						);
					}
				},
			},
		]);
	});
}
type Metadata = { fields: Omit<Account, "token">; access: ms.Access | gmail.Cached; check?: () => Promise<void> };
type Start = { method: string; user: string; email?: string; minutes: number; registration?: string; smtp?: boolean };
const reconnect = "Sending is enabled. Reconnect with Microsoft SMTP.Send consent.";
export function connection({ self, thing, caller, workspace }: ThingImplementArgs<typeof Mailbox.contract>) {
	const current = googleOAuth(self);
	function by() {
		if (caller.kind !== "person") throw invalid("args", "Only a person can connect a mailbox.");
		return { consumer: thing, workspace, person: caller.person };
	}
	return {
		registrations: (ctx: Context) => gmail.choices(by(), current, ctx),
		start: async (old: Account | null, { method, user, email, minutes, registration, smtp }: Start, ctx: Context) => {
			const authorizer = by();
			const signIns = await ctx.get(CredentialSignIns, { person: authorizer.person });
			const { admittedOrigin } = ctx;
			let target: { key: string; value: gmail.Target | ms.Target };
			if (method === "google") {
				if (smtp) throw invalid("args", "SMTP.Send consent is for Microsoft mailboxes only.");
				try {
					target = {
						key: "google",
						value: await gmail.targetFor(authorizer, current, old, registration ?? "", minutes, ctx),
					};
				} catch (e) {
					throw invalid("args", e instanceof MailError ? e.message : "Google sign-in is unavailable.");
				}
			} else {
				if (
					method !== "oauth" ||
					!/^[^\s@"\\]+@[^\s@"\\]+$/.test(user) ||
					(email && !/^[^\s@]+@[^\s@]+$/.test(email))
				)
					throw invalid("args", "Enter your Microsoft email address.");
				if (old && (!old.microsoft || old.user !== user))
					throw invalid("args", "Use a new Mailbox for another account.");
				if (old?.sending && !smtp) throw invalid("args", reconnect);
				target = {
					key: smtp ? "microsoft-smtp" : "microsoft",
					value: { user, email: email ?? "", minutes, smtp },
				};
			}
			return signIns.start(
				{ flow, method, thing, target, ...(admittedOrigin === undefined ? {} : { browserOrigin: admittedOrigin }) },
				ctx,
			);
		},
		finish: async (old: Account | null, attempt: AttemptId, root: string, ctx: Context) => {
			const authorizer = by();
			const { token, metadata } = await saveSignInCredential<Metadata>(
				{ person: authorizer.person, attempt, flow, thing, binding: "thing" },
				async (credential) => {
					const signed = credential as { google: gmail.Signed } | { microsoft: ms.Grant };
					if ("google" in signed) return gmail.candidate(authorizer, current, old, root, signed.google, ctx);
					const { client, identity, target, refresh, access } = signed.microsoft;
					if (client !== (await clientId(ctx))) throw new MailError("Microsoft app changed. Sign in again.");
					if (old && (old.microsoft?.identity !== identity || old.user !== target.user))
						throw new MailError("This mailbox belongs to a different account. Use a new Mailbox.");
					const { smtp, ...mailbox } = target;
					// Sending may have been enabled while an earlier, IMAP-only sign-in was pending.
					if (old?.sending && !smtp) throw new MailError(reconnect);
					const fields = {
						...mailbox,
						host: "outlook.office365.com",
						port: 993,
						microsoft: { client, identity, smtp },
					};
					syncConfig(fields);
					return { value: refresh, metadata: { fields, access } };
				},
				ctx,
			);
			try {
				await metadata.check?.();
			} catch (e) {
				await (await ctx.get(Secrets, {})).remove({ thing, token }, ctx);
				throw e;
			}
			return { config: { ...metadata.fields, token }, access: metadata.access };
		},
	};
}
