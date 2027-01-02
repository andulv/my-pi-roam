import { admin, arr, bool, method, obj, oneOf, opt, type Static, str } from "@earendil-works/pi-roam/v1";
import { cloud } from "./plugin.ts";
export const messages = cloud.messages({
	en: { title: "iCloud", access: "Connect and browse iCloud" },
	de: { title: "iCloud", access: "iCloud verbinden und durchsuchen" },
});
export const Browser = cloud.view("browser");
const Query = obj({
	op: oneOf(
		"status",
		"login",
		"verify",
		"disconnect",
		"drive",
		"albums",
		"photos",
		"next",
		"thumb",
		"preview",
		"download",
		"chunk",
	),
	key: opt(str({ max: 48 })),
	email: opt(str({ max: 320 })),
	secret: opt(str({ max: 1024 })),
	refresh: opt(bool()),
});
export type Request = Static<typeof Query>;
const V1 = cloud.thing("account", {
	version: 1,
	make: { atLeast: admin },
	state: { ready: bool() },
	methods: { query: method(Query, str()) },
	ticks: { access: { label: messages.message("access"), atLeast: admin, for: "people", gives: ["ready", "query"] } },
});
export const Media = cloud.route("original");
const key = str({ max: 48 });
export const Account = V1.evolve((e) =>
	e
		.addMethod(
			"browse",
			obj({
				op: oneOf("browse", "play", "full"),
				key: opt(key),
				order: opt(oneOf("asc", "desc", "native")),
				start: opt(str({ max: 10 })),
				end: opt(str({ max: 10 })),
			}),
			str(),
		)
		.addMethod("link", obj({ keys: arr(key, { min: 1, max: 200 }), video: bool() }), str())
		.changeTick("access", { gives: ["ready", "query", "browse", "link"] }),
);
