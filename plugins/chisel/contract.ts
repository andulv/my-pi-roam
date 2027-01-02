import { admin, method, obj, oneOf, type Static, str } from "@earendil-works/pi-roam/v1";
import { chisel } from "./plugin.ts";
export const server = "https://tunnel.catherder.eu";
export const socket = "127.0.0.1:18443";
export const view = chisel.view("client");
export const messages = chisel.messages({
	en: {
		title: "Chisel tunnel",
		manage: "Manage the Chisel client",
		route: `PlainApp · ${socket} → ${server}`,
		setup: "In a private terminal, run ssh -t herder@catherder.eu /srv/chisel/pi-code laptop. Replace laptop with a unique name for this Pi. Paste the one-line code below, not the phone code or an API token.",
		code: "Pi pairing code",
		connect: "Connect",
		forget: "Disconnect and forget",
		question: "Disconnect this Pi?",
		explain:
			"Stop the client and remove the local pairing from Pi’s vault. All Android devices using this tunnel will lose access. This does not revoke the code on the server.",
		invalid: "Use the Pi pairing code from the tunnel server.",
		idle: "Not paired",
		busy: "Another Chisel thing already manages this Pi’s forward.",
		starting: "Connecting…",
		online: "Connected to the tunnel server",
		retry: "Connection interrupted · retrying…",
		missing: "Verified Chisel 1.13.1 or setpriv not found. Check the installation on this Pi.",
		denied: "The server rejected this pairing or its fingerprint changed. Verify the server and pair again.",
		failed: "Cannot start the client. Check whether port 18443 is free on this Pi.",
		locked: "Pairing unavailable. Check Pi’s vault.",
		notice:
			"Runs in the background on this Pi. In Android device settings use chisel for the phone address. Check status there to test the phone itself.",
	},
});
export const State = oneOf("idle", "busy", "starting", "online", "retry", "missing", "denied", "failed", "locked");
export type State = Static<typeof State>;
export const Pairing = str({ max: 160 });
export const Tunnel = chisel.thing("tunnel", {
	version: 1,
	make: { atLeast: admin, for: "people" },
	state: { status: State },
	methods: { connect: method(obj({ code: Pairing })), disconnect: method() },
	ticks: {
		manage: {
			label: messages.message("manage"),
			for: "people",
			atLeast: admin,
			gives: ["status", "connect", "disconnect"],
		},
	},
});
