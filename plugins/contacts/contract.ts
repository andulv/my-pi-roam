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
	Server,
	type Static,
	str,
	type ThingId,
	viewer,
	WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { AttemptId } from "@earendil-works/pi-roam/v1/auth";
import { messages } from "./messages.ts";
import { Card, EditableCard, Key } from "./model.ts";
import { contactsPlugin } from "./plugin.ts";

export const Contacts = contactsPlugin.view("contacts");
export const pageSize = 50;
export const maxFile = 4 * 1024 * 1024;
const Source = { source: str({ max: 64 }) };
const outcome = { error: str(), id: str(), count: int() };
const Result = obj(outcome);
export const Cloud = oneOf("google", "outlook");
export type Cloud = Static<typeof Cloud>;
const Query = obj({
	anchor: opt(str({ max: 128 })),
	query: str({ max: 256 }),
	filter: oneOf("all", "favorites", "duplicates", "group"),
	group: str({ max: 80 }),
	sort: oneOf("given", "family", "company"),
	offset: int({ min: 0, max: 10000000 }),
});
export type Query = Static<typeof Query>;
const statusFields = {
	...Source,
	provider: oneOf("local", "google", "outlook"),
	email: str(),
};
const setup = oneOf("", "google", "outlook");
const OldStatus = obj({ ...statusFields, total: int(), setup });

const pageFields = {
	...statusFields,
	synced: str(),
	total: int(),
	matches: int(),
	offset: int(),
	groups: arr(str()),
	cards: arr(EditableCard),
};
const OldPage = obj({ ...pageFields, setup });
const BookV1 = contactsPlugin.thing("book", {
	version: 1,
	make: { atLeast: admin, for: "people" },
	state: { revision: int() },
	methods: {
		list: method(Query, obj(pageFields)),
		exportCards: method(obj({ id: str({ max: 128 }) }), obj({ error: str(), content: str() })),
		save: method(obj({ ...Source, card: EditableCard }), Result),
		remove: method(obj({ ...Source, ...Key }), Result),
		importCards: method(obj({ ...Source, content: str({ max: maxFile }) }), Result),
		registrations: method(obj({}), obj({ choices: arr(obj({ id: str(), name: str() })), error: str() })),
		startSignIn: method(
			obj({ provider: Cloud, registration: str({ max: 128 }), email: str({ max: 320 }) }),
			AttemptId,
		),
		finishSignIn: method(obj({ ...Source, attempt: AttemptId }), Result),
		refresh: method(obj(Source), Result),
		disconnect: method(obj(Source), Result),
	},
	ticks: {
		read: {
			label: messages.message("read"),
			atLeast: viewer,
			for: "people",
			gives: ["revision", "list", "exportCards"],
		},
		edit: {
			label: messages.message("edit"),
			atLeast: editor,
			for: "people",
			gives: ["read", "save", "remove", "importCards"],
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
const BookV2 = BookV1.evolve(
	(e) =>
		e
			.result("list", OldPage)
			.addMethod("accountStatus", obj({}), OldStatus)
			.changeTick("read", { gives: ["revision", "list", "exportCards", "accountStatus"] })
			.addMethod("chooseLocal", obj(Source), Result)
			.changeTick("manage", {
				gives: ["edit", "registrations", "startSignIn", "finishSignIn", "refresh", "disconnect", "chooseLocal"],
			}),
	{ input: obj({ provider: opt(oneOf("local", "google", "outlook")) }) },
);

export const Connected = oneOf("google", "outlook", "carddav");
export type Connected = Static<typeof Connected>;
const Provider = oneOf("local", "google", "outlook", "domeneshop");
const summary = {
	...statusFields,
	provider: Provider,
	setup: oneOf("", "google", "outlook", "domeneshop"),
	total: int(),
	bookName: str(),
	readOnly: bool(),
};
const AccountStatus = obj(summary);

const Page = obj({ ...pageFields, ...summary, cards: arr(Card) });

const credentials = { ...Source, user: str({ max: 320 }), password: str({ max: 1024 }) };
const DavBook = obj({ id: str(), name: str(), readOnly: bool() });
export type DavBook = Static<typeof DavBook>;
const BookV3 = BookV2.evolve(
	(e) =>
		e
			.result("list", Page)
			.result("save", obj({ ...outcome, conflict: opt(bool()) }))
			.result("accountStatus", AccountStatus)
			.addMethod("testDav", obj(credentials), obj({ books: arr(DavBook), error: str() }))
			.addMethod("connectDav", obj({ ...credentials, book: str({ max: 128 }) }), Result)
			.changeTick("manage", {
				gives: [
					"edit",
					"registrations",
					"startSignIn",
					"finishSignIn",
					"refresh",
					"disconnect",
					"chooseLocal",
					"testDav",
					"connectDav",
				],
			}),
	{ input: obj({ provider: opt(Provider) }) },
);

const DavPreset = oneOf("domeneshop", "icloud", "nextcloud", "fastmail", "custom");
const LegacyTarget = obj({ preset: DavPreset, server: str({ max: 2048 }) });
export type LegacyTarget = Static<typeof LegacyTarget>;
const Login = obj({ ...credentials, dav: LegacyTarget });
const current = {
	...summary,
	provider: oneOf("local", "google", "outlook", "carddav"),
	setup: oneOf("", "google", "outlook", "carddav"),
	dav: opt(LegacyTarget),
};
const StatusV4 = obj(current);
const PageV4 = obj({ ...pageFields, ...current, cards: arr(Card) });
// v3 calls never accept a user-specified endpoint. Legacy creation selects the default preset.
const BookV4 = BookV3.evolve(
	(e) =>
		e
			.result("list", PageV4)
			.result("accountStatus", StatusV4)
			.addMethod("testCardDav", Login, obj({ books: arr(DavBook), error: str() }))
			.addMethod("connectCardDav", obj({ ...credentials, dav: LegacyTarget, book: str({ max: 128 }) }), Result)
			.changeTick("manage", {
				gives: [
					"edit",
					"registrations",
					"startSignIn",
					"finishSignIn",
					"refresh",
					"disconnect",
					"chooseLocal",
					"testDav",
					"connectDav",
					"testCardDav",
					"connectCardDav",
				],
			}),
	{ input: obj({ provider: opt(oneOf("local", "google", "outlook", "domeneshop", "carddav")) }) },
);

// Presets are form shortcuts, not account types. Only the server URL crosses the wire.
const DavTarget = obj({ server: str({ max: 2048 }) });
export type DavTarget = Static<typeof DavTarget>;
const DavLogin = obj({ ...credentials, dav: DavTarget });
export type DavLogin = Static<typeof DavLogin>;
const common = { ...current, dav: opt(DavTarget) };
const StatusV5 = obj(common);
const PageV5 = obj({ ...pageFields, ...common, cards: arr(Card) });
export type AccountStatus = Static<typeof StatusV5>;
export type Page = Static<typeof PageV5>;
const BookV5 = BookV4.evolve((e) =>
	e
		.result("list", PageV5)
		.result("accountStatus", StatusV5)
		.args("testCardDav", DavLogin)
		.args("connectCardDav", obj({ ...credentials, dav: DavTarget, book: str({ max: 128 }) })),
);

// The workspace scopes a draft sign-in. Make replaces this temporary target with the new book ID.
export function draftThing(workspace: WorkspaceId) {
	return `make:catherder.contacts.book:${workspace}` as ThingId;
}
export const BookInput = obj({
	provider: opt(oneOf("local", "google", "outlook", "domeneshop", "carddav")),
	attempt: opt(AttemptId),
	book: opt(str({ max: 128 })),
});
export const Book = BookV5.evolve(
	(e) =>
		e
			.addMethod("convertLocal", obj(Source), Result)
			.addMethod("updatePassword", obj({ ...Source, password: credentials.password }), Result)
			.changeTick("manage", {
				gives: [
					"edit",
					"registrations",
					"startSignIn",
					"finishSignIn",
					"refresh",
					"disconnect",
					"chooseLocal",
					"testDav",
					"connectDav",
					"testCardDav",
					"connectCardDav",
					"convertLocal",
					"updatePassword",
				],
			}),
	{ input: BookInput },
);

// Only opaque, single-use handles reach Make. No secrets in the creation input.
export const BookDraft = contactsPlugin.remote("book-draft", {
	version: 1,
	params: { workspace: WorkspaceId },
	hostAddress: () => Server(),
	admission: obj({}),
	state: {},
	methods: {
		registrations: method(obj({}), obj({ choices: arr(obj({ id: str(), name: str() })), error: str() })),
		startSignIn: method(
			obj({ provider: Cloud, registration: str({ max: 128 }), email: str({ max: 320 }) }),
			AttemptId,
		),
		testCardDav: method(
			obj({ user: credentials.user, password: credentials.password, dav: DavTarget }),
			obj({ attempt: opt(AttemptId), books: arr(DavBook), error: str() }),
		),
		forget: method(obj({ attempt: AttemptId })),
	},
});
