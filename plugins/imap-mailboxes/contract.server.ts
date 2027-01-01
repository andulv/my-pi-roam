// Server-only delegated Graph access. Never share the app secret or a mailbox's grant.
import type { Ctx, PersonId, PiRoamPrincipal, Self, ThingId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { ServerRuntime, ThingKinds } from "@earendil-works/pi-roam/v1/server";
import type { CredentialInteraction } from "@earendil-works/pi-roam/v1/server/auth";
import { MicrosoftApp } from "./contract.ts";
import { mailPlugin } from "./plugin.ts";

type Context = Ctx<PiRoamPrincipal>;
export type Authorizer = { person: PersonId; workspace: WorkspaceId; consumer: ThingId };
export type Binding = { by: Authorizer; client: string; purpose: "outlook-contacts" | "outlook-calendar" };
export type Pin = { binding: Binding; revision: string };
type Tokens = { access: { token: string; until: number }; refresh: string };
export type Result<T> = { ok: true; value: T } | { ok: false; message: string };
export interface Backend {
	/** Pin the current application through sign-in and adoption; obtain a fresh revision for each renewal. */
	pin(by: Authorizer, ctx: Context): Promise<Result<Pin>>;
	signIn(
		pin: Pin,
		email: string,
		interaction: CredentialInteraction,
		ctx: Context,
	): Promise<Result<Tokens & { identity: string }>>;
	/** Persist the rotated refresh token before checking the pin again to use access. */
	renew(pin: Pin, refresh: string, ctx: Context): Promise<Result<Tokens>>;
}
export const OutlookContacts = mailPlugin.registry<Backend, ReadonlyMap<string, Backend>>("outlook-contacts", {
	version: 1,
});

export const OutlookCalendar = mailPlugin.registry<Backend, ReadonlyMap<string, Backend>>("outlook-calendar", {
	version: 1,
});

// Optional at runtime. Resolve only the implementation belonging to the active Microsoft Mail sign-in.
type Consumer = Pick<Self<PiRoamPrincipal>, "registry">;
export const outlookContacts = (self: Consumer) => outlook(self, OutlookContacts);
export const outlookCalendar = (self: Consumer) => outlook(self, OutlookCalendar);
function outlook(self: Consumer, registry: typeof OutlookContacts) {
	const runtime = self.registry(ServerRuntime);
	const kinds = self.registry(ThingKinds);
	return () => {
		const { host, plugins } = runtime.value;
		const owner = plugins.rows().byName(mailPlugin.name)?.plugin;
		if (!owner || kinds.value.get(MicrosoftApp.name)?.plugin !== owner) return undefined;
		return host.usableRegistry(registry)?.value.get(owner);
	};
}
