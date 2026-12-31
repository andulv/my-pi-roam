// Public to other server facets, not a remote object. No credentials or callbacks on a page/worker contract.
import {
	type Ctx,
	obj,
	oneOf,
	PersonId,
	type PiRoamPrincipal,
	type Self,
	type Static,
	str,
	ThingId,
	WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { ServerRuntime, ThingKinds } from "@earendil-works/pi-roam/v1/server";
import type { CredentialInteraction } from "@earendil-works/pi-roam/v1/server/auth";
import { Registration } from "./contract.ts";
import { authPlugin } from "./plugin.ts";

export type Context = Ctx<PiRoamPrincipal>;
export type Choice = { id: ThingId; name: string; clientId: string; agentMarked: boolean; web: boolean };
export const Purpose = oneOf("drive-view", "drive-agents", "gmail-imap");
export type Purpose = Static<typeof Purpose>;
export const Authorizer = obj({ person: PersonId, workspace: WorkspaceId, consumer: ThingId });
export type Authorizer = Static<typeof Authorizer>;
export const Binding = obj({ by: Authorizer, registration: ThingId, purpose: Purpose, client: str(), revision: str() });
export type Binding = Static<typeof Binding>;
export type Access = { token: string; until: number };
export type Grant = {
	binding: Binding;
	identity: string;
	email: string;
	scopes: string[];
	refresh: string;
	access: Access;
};
export type Request = { binding: Binding; scopes: string[] };
export type Failure = "permission" | "changed" | "unavailable" | "client" | "reauth";
export type Result<T> = { ok: true; value: T } | { ok: false; code: Failure; message: string };
export interface Backend {
	/** Changes on reload. Do not finish an attempt or reuse cached access across generations. */
	readonly generation: string;
	choices(by: Authorizer, ctx: Context): Promise<Result<Choice[]>>;
	bind(by: Authorizer, registration: ThingId, purpose: Purpose, ctx: Context): Promise<Result<Binding>>;
	check(binding: Binding, ctx: Context): Promise<Result<null>>;
	signIn(
		requests: Request[],
		loginHint: string,
		interaction: CredentialInteraction,
		ctx: Context,
	): Promise<Result<Grant[]>>;
	renew(request: Request, refresh: string, ctx: Context): Promise<Result<{ access: Access; refresh?: string }>>;
}
export const GoogleOAuth = authPlugin.registry<Backend, ReadonlyMap<string, Backend>>("oauth", { version: 1 });

/** Resolve at operation time. Declaring a hard registry dependency would park the consumer if the provider is off. */
export function googleOAuth(self: Pick<Self<PiRoamPrincipal>, "registry">) {
	const runtime = self.registry(ServerRuntime);
	const kinds = self.registry(ThingKinds);
	return () => {
		// Chord identifies a plugin by its source path; Pi identifies it by the chosen manifest name.
		const { host, plugins } = runtime.value;
		const owner = plugins.rows().byName(authPlugin.name)?.plugin;
		if (!owner || kinds.value.get(Registration.name)?.plugin !== owner) return undefined;
		return host.usableRegistry(GoogleOAuth)?.value.get(owner);
	};
}
