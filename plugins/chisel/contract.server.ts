import type { CallerKey, Ctx, PiRoamPrincipal, ThingId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { chisel } from "./plugin.ts";

/** Query as the person using the consuming Thing. Only the selected id is resolved at use time. */
export type Access = { workspace: WorkspaceId; callerKey: CallerKey };
export type Forward = { id: ThingId; name: string; port: number; online: boolean };
export interface Connections {
	list(by: Access, ctx: Ctx<PiRoamPrincipal>, only?: string): Promise<Forward[]>;
}
export const Forwards = chisel.registry<Connections, ReadonlyMap<string, Connections>>("forwards", { version: 2 });
