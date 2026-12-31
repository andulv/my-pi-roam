import { admin, arr, bool, bytes, method, obj, str, viewer } from "@earendil-works/pi-roam/v1";
import { messages } from "./messages.ts";
import { authPlugin } from "./plugin.ts";

/** Optional intermediate return when connecting the view and agent clients together. */
export const NEXT_PATH = authPlugin.route("next");

const addresses = arr(str({ max: 2048 }), { max: 256 });
export const RedirectEdit = { before: addresses, redirects: addresses };

/** The only input carrying credentials is an administrator's write-only import. No method returns them. */
export const Registration = authPlugin.thing("registration", {
	version: 2,
	make: { atLeast: admin, for: "people" },
	state: { clientId: str(), web: bool(), redirects: arr(str()), agentMarked: bool() },
	methods: {
		setRedirects: method(obj(RedirectEdit), obj({ error: str() })),
		setClient: method(obj({ file: bytes({ max: 32000 }), agentMarked: bool() }), obj({ error: str() })),
	},
	ticks: {
		read: {
			label: messages.message("read"),
			atLeast: viewer,
			for: "people",
			gives: ["clientId", "web", "redirects", "agentMarked"],
		},
		use: { label: messages.message("use"), atLeast: viewer, for: "people", gives: ["read"] },
		manage: {
			label: messages.message("manage"),
			atLeast: admin,
			for: "people",
			gives: ["use", "setClient", "setRedirects"],
		},
	},
});
