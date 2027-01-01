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
};
const setup = oneOf("", "google", "outlook");
const AccountStatus = obj({ ...statusFields, total: int(), setup });
export type AccountStatus = Static<typeof AccountStatus>;
const pageFields = {
	...statusFields,
	synced: str(),
	from: str(),
	to: str(),
	total: int(),
	events: arr(Item),
	truncated: bool(),
};
const Page = obj({ ...pageFields, setup });
export type Page = Static<typeof Page>;
const CalendarV1 = calendarPlugin.thing("calendar", {
	version: 1,
	make: { atLeast: admin, for: "people" },
	state: { revision: int() },
	methods: {
		list: method(Query, obj(pageFields)),
		exportEvents: method(obj({ id: str({ max: 64 }) }), obj({ error: str(), content: str() })),
		save: method(obj({ ...Source, ...Key, fields: Fields }), Result),
		remove: method(obj({ ...Source, ...Key }), Result),
		importEvents: method(obj({ ...Source, ...Zone, content: str({ max: maxFile }) }), Result),
		registrations: method(obj({}), obj({ choices: arr(obj({ id: str(), name: str() })), error: str() })),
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
			gives: ["revision", "list", "exportEvents"],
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
			gives: ["edit", "registrations", "startSignIn", "finishSignIn", "refresh", "disconnect"],
		},
	},
});

// Keep empty creation inputs local for existing callers. Only a provider choice crosses the make boundary.
export const Calendar = CalendarV1.evolve(
	(e) =>
		e
			.result("list", Page)
			.addMethod("accountStatus", obj({}), AccountStatus)
			.changeTick("read", { gives: ["revision", "list", "exportEvents", "accountStatus"] })
			.addMethod("chooseLocal", obj(Source), Result)
			.changeTick("manage", {
				gives: ["edit", "registrations", "startSignIn", "finishSignIn", "refresh", "disconnect", "chooseLocal"],
			}),
	{ input: obj({ provider: opt(oneOf("local", "google", "outlook")) }) },
);
