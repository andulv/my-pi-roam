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
const Provider = oneOf("local", "google", "outlook", "carddav");
const DavTarget = obj({ server: str({ max: 2048 }) });
export type DavTarget = Static<typeof DavTarget>;
const DavLogin = obj({ user: str({ max: 320 }), password: str({ max: 1024 }), dav: DavTarget });
export type DavLogin = Static<typeof DavLogin>;
const DavBook = obj({ id: str(), name: str(), readOnly: bool() });
export type DavBook = Static<typeof DavBook>;
const summary = {
	...Source,
	provider: Provider,
	email: str(),
	total: int(),
	bookName: str(),
	readOnly: bool(),
	dav: opt(DavTarget),
};
const AccountStatus = obj(summary);
export type AccountStatus = Static<typeof AccountStatus>;
const Page = obj({ ...summary, synced: str(), matches: int(), offset: int(), groups: arr(str()), cards: arr(Card) });
export type Page = Static<typeof Page>;

// The workspace scopes a draft sign-in. Make replaces this temporary target with the new book ID.
export function draftThing(workspace: WorkspaceId) {
	return `make:catherder.contacts.book:${workspace}` as ThingId;
}
export const BookInput = obj({
	provider: opt(Provider),
	attempt: opt(AttemptId),
	book: opt(str({ max: 128 })),
});
export const Book = contactsPlugin.thing("book", {
	version: 7,
	input: BookInput,
	make: { atLeast: admin, for: "people" },
	state: { revision: int() },
	methods: {
		list: method(Query, Page),
		accountStatus: method(obj({}), AccountStatus),
		exportCards: method(obj({ id: str({ max: 128 }) }), obj({ error: str(), content: str() })),
		save: method(obj({ ...Source, card: EditableCard }), obj({ ...outcome, conflict: opt(bool()) })),
		remove: method(obj({ ...Source, ...Key }), Result),
		importCards: method(obj({ ...Source, content: str({ max: maxFile }) }), Result),
		registrations: method(obj({}), obj({ choices: arr(obj({ id: str(), name: str() })), error: str() })),
		startSignIn: method(
			obj({ provider: Cloud, registration: str({ max: 128 }), email: str({ max: 320 }) }),
			AttemptId,
		),
		finishSignIn: method(obj({ ...Source, attempt: AttemptId }), Result),
		refresh: method(obj(Source), Result),
		convertLocal: method(obj(Source), Result),
		updatePassword: method(obj({ ...Source, password: str({ max: 1024 }) }), Result),
	},
	ticks: {
		read: {
			label: messages.message("read"),
			atLeast: viewer,
			for: "people",
			gives: ["revision", "list", "exportCards", "accountStatus"],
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
			gives: ["edit", "registrations", "startSignIn", "finishSignIn", "refresh", "convertLocal", "updatePassword"],
		},
	},
});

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
		testCardDav: method(DavLogin, obj({ attempt: opt(AttemptId), books: arr(DavBook), error: str() })),
		forget: method(obj({ attempt: AttemptId })),
	},
});
