import { admin, int, method, nul, obj, oneOf, type Static, str, union, viewer } from "@earendil-works/pi-roam/v1";
import { chisel } from "./plugin.ts";

export const messages = chisel.messages({
	en: {
		title: "Chisel connection",
		manage: "Manage the Chisel connection",
		use: "Use the Chisel connection",
		make: "Name this connection so you can select it in other plugins. Configure the server and ports in Settings.",
		server: "Server URL",
		code: "Pi pairing code",
		local: "Local port",
		remote: "Server port",
		connect: "Connect",
		save: "Save and reconnect",
		forget: "Disconnect and forget",
		question: "Disconnect this tunnel?",
		explain: "Stop this forward and forget its pairing on Pi. This does not revoke the login on the server.",
		notice:
			"Choose an unused local port on this Pi. The listener is shared across projects on Pi’s loopback, even if the connection is private.",
		invalid: "Check the HTTPS server address and Pi pairing code. Disconnect before changing servers.",
		badPort: "Use a local port from 1024 to 65535 and a server port from 1 to 65535.",
		busy: "Another Chisel connection uses this local port. Choose a different port.",
		idle: "Not paired",
		starting: "Connecting…",
		online: "Connected to the tunnel server",
		retry: "Connection interrupted · retrying…",
		missing: "Verified Chisel 1.13.1 or setpriv not found. Check the installation on this Pi.",
		denied: "The server rejected the pairing, fingerprint or forward. Check the server and permitted port.",
		failed: "Cannot start the client. Check that the local port is free.",
		locked: "Pairing unavailable. Check Pi’s vault.",
	},
});
export const State = oneOf("idle", "starting", "online", "retry", "missing", "denied", "failed", "locked");
export type State = Static<typeof State>;
export const Config = obj({
	server: str({ min: 1, max: 300 }),
	local: int({ min: 1024, max: 65535 }),
	remote: int({ min: 1, max: 65535 }),
});
export type Config = Static<typeof Config>;
export const Current = union([Config, nul()]);
export const Save = obj({ config: Config, code: str({ max: 160 }) });
export const Connection = chisel.thing("connection", {
	version: 1,
	make: { atLeast: admin, for: "people" },
	state: { status: State, config: Current },
	methods: { save: method(Save), disconnect: method() },
	ticks: {
		use: { label: messages.message("use"), for: "people", atLeast: viewer, gives: ["status"] },
		manage: {
			label: messages.message("manage"),
			for: "people",
			atLeast: admin,
			gives: ["use", "config", "save", "disconnect"],
		},
	},
});
export function validServer(server: string) {
	if (!/^https:\/\/[A-Za-z0-9.-]+(?::[0-9]{1,5})?\/?$/.test(server)) return false;
	return URL.canParse(server) && new URL(server).port !== "0";
}
