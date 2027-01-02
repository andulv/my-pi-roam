import { admin, bytes, method, obj, str, viewer } from "@earendil-works/pi-roam/v1";
import { AttemptId } from "@earendil-works/pi-roam/v1/auth";
import { messages } from "./messages.ts";
import { authPlugin } from "./plugin.ts";

const id = str({ max: 64 });
export const Registration = authPlugin.thing("registration", {
	version: 1,
	make: { atLeast: admin, for: "people" },
	state: { clientId: str() },
	methods: {
		startCheck: method(obj({ id }), AttemptId),
		setClient: method(obj({ attempt: AttemptId, id, secret: bytes({ max: 1024 }) }), obj({ error: str() })),
	},
	ticks: {
		read: { label: messages.message("read"), atLeast: viewer, for: "people", gives: ["clientId"] },
		use: { label: messages.message("use"), atLeast: viewer, for: "people", gives: ["read"] },
		manage: {
			label: messages.message("manage"),
			atLeast: admin,
			for: "people",
			gives: ["use", "startCheck", "setClient"],
		},
	},
});
