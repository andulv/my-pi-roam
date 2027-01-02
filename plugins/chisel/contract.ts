import { admin, arr, int, method, nul, obj, oneOf, type Static, str, union } from "@earendil-works/pi-roam/v1";
import { chisel } from "./plugin.ts";

export const messages = chisel.messages({
	en: {
		title: "Chisel",
		manage: "Manage the Chisel client",
		server: "Server URL",
		code: "Pi pairing code",
		setup: "Enter the HTTPS server address and the private pairing code issued for this Pi.",
		name: "Name",
		local: "Local port",
		remote: "Server port",
		add: "Add connection",
		remove: "Remove",
		connect: "Connect",
		save: "Save and reconnect",
		forget: "Disconnect and forget",
		question: "Disconnect this Pi?",
		explain:
			"Stop all forwards and remove this configuration and pairing from Pi’s vault. This does not revoke access on the server.",
		notice:
			"Connections listen on Pi’s loopback only. Renaming or removing one breaks links to that name. Saving restarts all forwards.",
		invalid: "Check the HTTPS server address and Pi pairing code. Disconnect before changing servers.",
		badForward:
			"Use unique names (letters, digits, dots, underscores or hyphens), unique local ports (1024–65535) and server ports (1–65535).",
		idle: "Not paired",
		starting: "Connecting…",
		online: "Connected to the tunnel server",
		retry: "Connection interrupted · retrying…",
		missing: "Verified Chisel 1.13.1 or setpriv not found. Check the installation on this Pi.",
		denied: "The server rejected the pairing, fingerprint or a forward. Check the server and permitted ports.",
		failed: "Cannot start the client. Check that all local ports are free.",
		locked: "Pairing unavailable. Check Pi’s vault.",
	},
});
export const State = oneOf("idle", "starting", "online", "retry", "missing", "denied", "failed", "locked");
export type State = Static<typeof State>;
const Forward = obj({
	name: str({ min: 1, max: 64 }),
	local: int({ min: 1024, max: 65535 }),
	remote: int({ min: 1, max: 65535 }),
});
const Server = str({ min: 1, max: 300 });
export const Config = obj({ server: Server, forwards: arr(Forward, { min: 1, max: 32 }) });
export type Config = Static<typeof Config>;
export const Current = union([Config, nul()]);
export const Save = obj({ config: Config, code: str({ max: 160 }) });
export const Settings = chisel.thing("settings", {
	version: 1,
	seed: { name: "Chisel", input: {} },
	state: { status: State, config: Current },
	methods: { save: method(Save), disconnect: method() },
	ticks: {
		manage: {
			label: messages.message("manage"),
			for: "people",
			atLeast: admin,
			gives: ["status", "config", "save", "disconnect"],
		},
	},
});

export function validServer(server: string) {
	if (!/^https:\/\/[A-Za-z0-9.-]+(?::[0-9]{1,5})?\/?$/.test(server)) return false;
	return URL.canParse(server) && new URL(server).port !== "0";
}
export function validForwards(rows: Config["forwards"]) {
	return (
		rows.length > 0 &&
		rows.length <= 32 &&
		new Set(rows.map((r) => r.name)).size === rows.length &&
		new Set(rows.map((r) => r.local)).size === rows.length &&
		rows.every(
			({ name, local, remote }) =>
				/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,63}$/.test(name) &&
				Number.isInteger(local) &&
				local >= 1024 &&
				local <= 65535 &&
				Number.isInteger(remote) &&
				remote >= 1 &&
				remote <= 65535,
		)
	);
}
