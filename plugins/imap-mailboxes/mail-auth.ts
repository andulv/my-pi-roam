// Both sign-in methods share pi.auth's person/thing-bound, single-use adoption.
import { contribute, type FacetHost, invalid, type PiRoamPrincipal } from "@earendil-works/pi-roam/v1";
import { type AttemptId, flowOf } from "@earendil-works/pi-roam/v1/auth";
import type { ThingImplementArgs } from "@earendil-works/pi-roam/v1/server";
import { CredentialFlows, CredentialSignIns, saveSignInCredential } from "@earendil-works/pi-roam/v1/server/auth";
import { Secrets } from "@earendil-works/pi-roam/v1/server/secrets";
import type { Context } from "catherder-google-auth/server";
import { Mailbox, type SignInMethod, type StartSignIn, signInTarget } from "./contract.ts";
import { messages } from "./messages.ts";
import * as oauth from "./oauth.ts";
import { mailPlugin } from "./plugin.ts";
import { MailError } from "./process.ts";
import type { Account } from "./sync.ts";

const flow = flowOf(Mailbox);
export function serveMailAuth(host: FacetHost<PiRoamPrincipal>) {
	contribute(host, mailPlugin.id("mailbox-flow"), (self) => {
		const apps = oauth.providers(self);
		self.contribute(CredentialFlows, [
			{
				flow,
				methods: [
					{ method: "microsoft", label: messages.message("signIn"), browser: true },
					{ method: "google", label: messages.message("google"), browser: true },
				],
				failures: "own",
				run: async (interaction, { method, thing, target }, ctx) => {
					try {
						const request = target as oauth.Target;
						if (!thing || request?.method !== method) throw new MailError("Start sign-in from a mailbox.");
						return await oauth.signIn(thing, apps, request, interaction, ctx);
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
type Metadata = Awaited<ReturnType<typeof oauth.candidate>>["metadata"];
export function connection({ self, thing, caller, workspace }: ThingImplementArgs<typeof Mailbox.contract>) {
	const apps = oauth.providers(self);
	function by() {
		if (caller.kind !== "person") throw invalid("args", "Only a person can connect a mailbox.");
		return { consumer: thing, workspace, person: caller.person };
	}
	return {
		registrations: async (method: SignInMethod, ctx: Context) => ({
			choices: await oauth.choices(by(), apps, method, ctx),
		}),
		start: async (old: Account | null, args: StartSignIn, ctx: Context) => {
			const authorizer = by();
			const signIns = await ctx.get(CredentialSignIns, { person: authorizer.person });
			const { admittedOrigin } = ctx;
			const { method, registration, smtp } = args;
			const value = await oauth.targetFor(authorizer, apps, old, args, ctx).catch((e) => {
				throw invalid("args", e instanceof MailError ? e.message : "Sign-in is unavailable.");
			});
			const target = { key: signInTarget(registration, smtp), value };
			return signIns.start(
				{ flow, method, thing, target, ...(admittedOrigin === undefined ? {} : { browserOrigin: admittedOrigin }) },
				ctx,
			);
		},
		finish: async (old: Account | null, attempt: AttemptId, root: string, ctx: Context) => {
			const authorizer = by();
			const { token, metadata } = await saveSignInCredential<Metadata>(
				{ person: authorizer.person, attempt, flow, thing, binding: "thing" },
				(credential) => oauth.candidate(authorizer, apps, old, root, credential as oauth.Signed, ctx),
				ctx,
			);
			try {
				await metadata.check();
			} catch (e) {
				await (await ctx.get(Secrets, {})).remove({ thing, token }, ctx);
				throw e;
			}
			return { config: { ...metadata.fields, token }, access: metadata.access };
		},
	};
}
