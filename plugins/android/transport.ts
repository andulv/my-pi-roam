import { lookup } from "node:dns/promises";
import { type PiRoamPrincipal, plugin, type Self } from "@earendil-works/pi-roam/v1";
import { ServerRuntime } from "@earendil-works/pi-roam/v1/server";
import { type Endpoint, lan, privateIp } from "./connection.ts";
import type { Choices } from "./contract.ts";
import { PhoneError } from "./plainapp.ts";

// Mirror only the server registry key and shape. Android builds even without the Chisel source tree.
const chisel = plugin("catherder.chisel");
interface Connections {
	list(): Choices["items"];
	resolve(name: string): { port: number; online: boolean } | undefined;
}
const Forwards = chisel.registry<Connections, ReadonlyMap<string, Connections>>("forwards", { version: 1 });
export function transport(self: Pick<Self<PiRoamPrincipal>, "registry">) {
	const runtime = self.registry(ServerRuntime);
	// Never hold a registry dependency on the optional plugin or cache a resolved port.
	function current() {
		const { host, plugins } = runtime.value;
		const owner = plugins.rows().byName(chisel.name)?.plugin;
		if (!owner) return "missing";
		return host.usableRegistry(Forwards)?.value.get(owner) ?? "unavailable";
	}
	return {
		list(): Choices {
			const provider = current();
			return typeof provider === "string" ? { provider, items: [] } : { provider: "ready", items: provider.list() };
		},
		async target(address: string) {
			if (!address.startsWith("chisel:")) return local(address);
			return tunnel(current(), address.slice("chisel:".length));
		},
	};
}
export function tunnel(provider: Connections | "missing" | "unavailable", name: string): Endpoint {
	if (provider === "missing") throw new PhoneError("chiselMissing");
	if (provider === "unavailable") throw new PhoneError("chiselUnavailable");
	const forward = provider.resolve(name);
	if (!forward) throw new PhoneError("forwardMissing");
	if (!forward.online) throw new PhoneError("forwardOffline");
	return { host: "127.0.0.1", port: forward.port };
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
