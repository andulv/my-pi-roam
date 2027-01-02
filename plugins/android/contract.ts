import { admin, arr, int, method, nul, obj, type Static, str, union } from "@earendil-works/pi-roam/v1";
import { android } from "./plugin.ts";
export const framePath = android.route("plainapp");
export const AndroidView = android.view("phone");
export const messages = android.messages({
	en: {
		title: "Android device",
		settings: "Device settings",
		browser: "PlainApp",
		native: "Native",
		reload: "Reload PlainApp",
		separate: "Open PlainApp in a new browser tab",
		notSet: "Connect a phone in Device settings to use PlainApp here.",
		privateTunnel:
			"The tunnel is private to Pi. Use Native for device checks. The embedded web UI needs a LAN address reachable from your browser.",
		manage: "Manage the PlainApp connection",
		host: "Phone address",
		hostHint:
			"Use chisel for the server tunnel (18443), or enter the phone’s private IPv4 address on this LAN (8443).",
		pin: "Phone certificate · SHA-256",
		pinHint: "Use the verified PlainApp HTTPS fingerprint, not the Chisel key. Colons are optional.",
		id: "Client ID",
		secret: "API token or PlainApp cURL example",
		hint: "In PlainApp → Connections → API Tokens, create a dedicated token. Paste the cURL example below and leave Client ID empty, or enter both values separately. Only the two headers are read. No command is run.",
		privacy:
			"Only administrators can connect and check this phone. This check reads device status and permissions, not personal content. The token itself may grant broader access.",
		linked: (address: string) => `Paired with ${address} · credentials in Pi’s vault`,
		empty: "No phone connected",
		save: "Test and save",
		replace: "Test and replace",
		test: "Check status",
		tunnel: "Test and switch to Chisel",
		tunnelHint:
			"Uses the saved phone certificate and credentials. Switches Native to the local tunnel only after a successful check. PlainApp’s browser tab needs LAN mode.",
		remove: "Disconnect",
		question: "Disconnect this phone?",
		forget: "Remove this client ID and token from Pi’s vault. To revoke the token, also delete it in PlainApp.",
		device: (name: string, ms: number) => `${name} · ${ms} ms`,
		access: (items: string) => `Allowed in PlainApp: ${items || "—"}`,
		features: (items: string) => `Supported: ${items || "—"}`,
		battery: (level: string, space: string) => `Battery ${level} · ${space} free`,
		invalid: "Check the address, certificate fingerprint and PlainApp credentials.",
		pinWrong: "The phone certificate does not match. No credentials were sent.",
		offline: "Could not reach PlainApp. Check the network, HTTPS address and tunnel.",
		denied: "PlainApp refused access. Check the token, matching client ID and phone permissions.",
		badReply: "Unexpected PlainApp response. Check the app version and API permissions.",
		missing: "No credentials saved. Connect the phone first.",
	},
});
export const Status = obj({
	name: str(),
	ms: int(),
	access: arr(str()),
	features: arr(str()),
	battery: str(),
	space: str(),
});
export type Status = Static<typeof Status>;
export const Summary = union([obj({ host: str(), pin: str() }), nul()]);
export const Device = android.thing("device", {
	version: 2,
	make: { atLeast: admin, for: "people" },
	input: obj({}),
	state: { connection: Summary },
	methods: {
		save: method(
			obj({
				host: str({ max: 32 }),
				pin: str({ max: 100 }),
				clientId: str({ max: 128 }),
				token: str({ max: 2048 }),
			}),
			Status,
		),
		check: method(obj({}), Status),
		switchToTunnel: method(obj({}), Status),
		disconnect: method(),
	},
	ticks: {
		manage: {
			label: messages.message("manage"),
			for: "people",
			atLeast: admin,
			gives: ["connection", "save", "check", "switchToTunnel", "disconnect"],
		},
	},
});
