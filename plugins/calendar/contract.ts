import {
	admin,
	arr,
	bool,
	editor,
	int,
	method,
	obj,
	oneOf,
	opt,
	type Static,
	str,
	viewer,
} from "@earendil-works/pi-roam/v1";
import { AttemptId } from "@earendil-works/pi-roam/v1/auth";
import { messages } from "./messages.ts";
import { Fields, Item, Key } from "./model.ts";
import { calendarPlugin } from "./plugin.ts";
export const Planner = calendarPlugin.view("planner");
export const maxFile = 2 * 1024 * 1024;
const Source = { source: str({ max: 64 }) };
const Result = obj({ error: str(), id: str(), count: int() });
export const Cloud = oneOf("google", "outlook");
export type Cloud = Static<typeof Cloud>;
const Zone = { zone: str({ max: 100 }) };
const Range = { from: str({ max: 10 }), to: str({ max: 10 }), ...Zone };
const Query = obj({ ...Range, query: str({ max: 256 }) });
export type Query = Static<typeof Query>;
export type Window = Omit<Query, "query">;
const statusFields = {
	...Source,
	provider: oneOf("local", "google", "outlook"),
	email: str(),
	setup: oneOf("", "google", "outlook"),
	total: int(),
};
const AccountStatus = obj(statusFields);
export type AccountStatus = Static<typeof AccountStatus>;
const Page = obj({
	...statusFields,
	synced: str(),
	from: str(),
	to: str(),
	events: arr(Item),
	truncated: bool(),
});
export type Page = Static<typeof Page>;
export const Calendar = calendarPlugin.thing("calendar", {
	version: 3,
	input: obj({ provider: opt(oneOf("local", "google", "outlook")) }),
	make: { atLeast: admin, for: "people" },
	state: { revision: int() },
	methods: {
		list: method(Query, Page),
		accountStatus: method(obj({}), AccountStatus),
		chooseLocal: method(obj(Source), Result),
		exportEvents: method(obj({ id: str({ max: 64 }) }), obj({ error: str(), content: str() })),
		save: method(obj({ ...Source, ...Key, fields: Fields }), Result),
		remove: method(obj({ ...Source, ...Key }), Result),
		importEvents: method(obj({ ...Source, ...Zone, content: str({ max: maxFile }) }), Result),
		registrations: method(
			obj({ provider: Cloud }),
			obj({ choices: arr(obj({ id: str(), name: str() })), error: str() }),
		),
		startSignIn: method(
			obj({ provider: Cloud, registration: str({ max: 128 }), email: str({ max: 320 }) }),
			AttemptId,
		),
		finishSignIn: method(obj({ ...Source, ...Range, attempt: AttemptId }), Result),
		refresh: method(obj({ ...Source, ...Range }), Result),
		disconnect: method(obj(Source), Result),
	},
	ticks: {
		read: {
			label: messages.message("read"),
			atLeast: viewer,
			for: "people",
			gives: ["revision", "list", "exportEvents", "accountStatus"],
		},
		edit: {
			label: messages.message("edit"),
			atLeast: editor,
			for: "people",
			gives: ["read", "save", "remove", "importEvents"],
		},
		manage: {
			label: messages.message("manage"),
			atLeast: admin,
			for: "people",
			gives: ["edit", "registrations", "startSignIn", "finishSignIn", "refresh", "disconnect", "chooseLocal"],
		},
	},
});
