import { admin, arr, bool, method, obj, oneOf, opt, type Static, str } from "@earendil-works/pi-roam/v1";
import { cloud } from "./plugin.ts";
export const messages = cloud.messages({
	en: { services: "Browse additional iCloud services", title: "iCloud", access: "Connect and browse iCloud" },
	de: { services: "Weitere iCloud-Dienste anzeigen", title: "iCloud", access: "iCloud verbinden und durchsuchen" },
});
export const Browser = cloud.view("browser");
const Extra = obj({
	op: oneOf(
		"calendar",
		"invites",
		"trash",
		"reminders",
		"tasks",
		"completed",
		"notes",
		"folder",
		"note",
		"aliases",
		"family",
		"devices",
		"find",
		"storage",
	),
	key: opt(str({ max: 48 })),
	refresh: opt(bool()),
});
export type ExtraRequest = Static<typeof Extra>;
const Query = obj({
	op: oneOf(
		"status",
		"login",
		"verify",
		"disconnect",
		"drive",
		"albums",
		"shared",
		"browse",
		"next",
		"resources",
		"thumb",
		"preview",
		"play",
		"full",
		"chunk",
	),
	key: opt(str({ max: 48 })),
	email: opt(str({ max: 320 })),
	secret: opt(str({ max: 1024 })),
	refresh: opt(bool()),
	order: opt(oneOf("asc", "desc", "native")),
	start: opt(str({ max: 10 })),
	end: opt(str({ max: 10 })),
});
export type Request = Static<typeof Query>;
export const Media = cloud.route("original");
export const Account = cloud.thing("account", {
	version: 4,
	make: { atLeast: admin },
	state: { ready: bool() },
	methods: {
		query: method(Query, str()),
		extra: method(Extra, str()),
		link: method(obj({ keys: arr(str({ max: 48 }), { min: 1, max: 200 }), variant: str({ max: 24 }) }), str()),
	},
	ticks: {
		services: { label: messages.message("services"), atLeast: admin, for: "people", gives: ["access", "extra"] },
		access: { label: messages.message("access"), atLeast: admin, for: "people", gives: ["ready", "query", "link"] },
	},
});
