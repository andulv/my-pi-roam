import { lookup } from "node:dns/promises";
import {
	type CallerKey,
	type Ctx,
	type PiRoamPrincipal,
	plugin,
	type Self,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { ServerRuntime } from "@earendil-works/pi-roam/v1/server";
import { type Endpoint, lan, privateIp } from "./connection.ts";
import type { Choices } from "./contract.ts";
import { PhoneError } from "./plainapp.ts";

// Mirror only the server registry key and shape. Android builds even without the Chisel source tree.
const chisel = plugin("catherder.chisel");
type Context = Ctx<PiRoamPrincipal>;
type Access = { workspace: WorkspaceId; callerKey: CallerKey };
interface Connections {
	list(by: Access, ctx: Context, only?: string): Promise<Choices["items"]>;
}
const Forwards = chisel.registry<Connections, ReadonlyMap<string, Connections>>("forwards", { version: 2 });
export function transport(self: Pick<Self<PiRoamPrincipal>, "registry">, by: Access) {
	const runtime = self.registry(ServerRuntime);
	// Resolve the optional provider and check this caller's access on every operation.
	async function list(ctx: Context, only?: string): Promise<Choices> {
		const { host, plugins } = runtime.value;
		const owner = plugins.rows().byName(chisel.name)?.plugin;
		if (!owner) return { provider: "missing", items: [] };
		const service = host.usableRegistry(Forwards)?.value.get(owner);
		if (!service) return { provider: "unavailable", items: [] };
		return { provider: "ready", items: await service.list(by, ctx, only) };
	}
	return {
		list,
		async target(address: string, ctx: Context): Promise<Endpoint> {
			if (!address.startsWith("chisel:")) return local(address);
			const id = address.slice("chisel:".length);
			const { provider, items } = await list(ctx, id);
			if (provider === "missing") throw new PhoneError("chiselMissing");
			if (provider === "unavailable") throw new PhoneError("chiselUnavailable");
			const forward = items.find((r) => r.id === id);
			if (!forward) throw new PhoneError("forwardMissing");
			if (!forward.online) throw new PhoneError("forwardOffline");
			return { host: "127.0.0.1", port: forward.port };
		},
	};
}
// Use the checked numeric address for the actual connection. No second DNS lookup on connect.
export async function local(address: string): Promise<Endpoint> {
	const target = address.startsWith("https://") && lan(address);
	if (!target) throw new PhoneError("noRoute");
	if (privateIp(target.host)) return target;
	const ip = await lookup(target.host, { family: 4 }).catch(() => undefined);
	if (!ip || !privateIp(ip.address)) throw new PhoneError("lanOnly");
	return { host: ip.address, port: target.port };
}
