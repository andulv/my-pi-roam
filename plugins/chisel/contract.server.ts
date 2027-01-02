import { chisel } from "./plugin.ts";

/** Optional, server-only. Never publish credentials, server addresses or arbitrary destinations. */
export interface Connections {
	list(): { name: string; online: boolean }[];
	resolve(name: string): { port: number; online: boolean } | undefined;
}
export const Forwards = chisel.registry<Connections, ReadonlyMap<string, Connections>>("forwards", { version: 1 });
