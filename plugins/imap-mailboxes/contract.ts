import {
	admin,
	arr,
	bool,
	bytes,
	type IdOf,
	int,
	method,
	obj,
	oneOf,
	opt,
	type Static,
	str,
	ThingId,
	viewer,
} from "@earendil-works/pi-roam/v1";
import { AttemptId } from "@earendil-works/pi-roam/v1/auth";
import { messages } from "./messages.ts";
import { mailPlugin } from "./plugin.ts";
export const Reader = mailPlugin.view("reader");
export const Commands = ["search", "show", "address", "count", "help"] as const;
export type Command = (typeof Commands)[number];
export const Args = arr(str({ max: 8192 }), { max: 64 });
export const Output = obj({ output: str(), error: str() });
const Account = {
	host: str({ max: 253 }),
	user: str({ max: 320 }),
	email: opt(str({ max: 320 })),
	port: int({ min: 1, max: 65535 }),
	minutes: int({ min: 0, max: 1440 }),
};
const Status = obj({
	...Account,
	microsoft: bool(),
	clientReady: bool(),
	app: ThingId,
	phase: str(),
	last: str(),
	attempt: str(),
	error: str(),
	available: bool(),
});
export type Status = Static<typeof Status>;
const Folder = obj({ name: str(), total: int(), unread: int() });
export type Folder = Static<typeof Folder>;
const Row = obj({
	id: str(),
	subject: str(),
	from: str(),
	recipients: opt(obj({ to: str(), cc: str() })),
	date: int(),
	unread: bool(),
	count: int(),
	attachment: bool(),
});
export type Row = Static<typeof Row>;
const Letter = obj({
	id: str(),
	subject: str(),
	from: str(),
	to: str(),
	cc: str(),
	date: int(),
	plain: str(),
	html: str(),
	files: arr(obj({ part: int(), name: str(), size: int(), mime: opt(str()) })),
});
export type Letter = Static<typeof Letter>;
export const MicrosoftApp = mailPlugin.thing("microsoft", {
	version: 1,
	seed: { name: "Microsoft Mail sign-in", input: {} },
	state: { client: str() },
	methods: { setClient: method(obj({ id: str({ max: 64 }), secret: bytes({ max: 4096 }) }), obj({ error: str() })) },
	ticks: {
		read: { label: messages.message("clientRead"), atLeast: viewer, gives: ["client"] },
		manage: { label: messages.message("clientManage"), atLeast: admin, for: "people", gives: ["read", "setClient"] },
	},
});
export const Mailbox = mailPlugin.thing("mailbox", {
	version: 1,
	make: { atLeast: admin },
	state: { ready: bool() },
	methods: {
		status: method(obj({}), Status),
		configure: method(obj({ ...Account, password: str({ max: 1024 }) }), obj({ error: str() })),
		startSignIn: method(
			obj({ method: str(), user: Account.user, email: Account.email, minutes: Account.minutes }),
			AttemptId,
		),
		finishSignIn: method(obj({ attempt: AttemptId }), obj({ error: str() })),
		refresh: method(obj({}), obj({ error: str() })),
		run: method(obj({ command: oneOf(...Commands), args: Args }), Output),
		folders: method(obj({}), obj({ folders: arr(Folder), error: str() })),
		list: method(
			obj({
				folder: str({ max: 1024 }),
				query: str({ max: 4096 }),
				threads: bool(),
				offset: int({ min: 0, max: 10000000 }),
			}),
			obj({ rows: arr(Row), more: bool(), error: str() }),
		),
		openMail: method(obj({ id: str({ max: 4096 }), thread: bool() }), obj({ letters: arr(Letter), error: str() })),
		download: method(
			obj({ id: str({ max: 4096 }), part: int({ min: 1 }) }),
			obj({ content: opt(bytes({ max: 12 * 1024 * 1024 })), error: str() }),
		),
	},
	ticks: {
		read: {
			label: messages.message("read"),
			atLeast: viewer,
			gives: ["ready", "status", "run", "folders", "list", "openMail", "download"],
		},
		manage: {
			label: messages.message("manage"),
			atLeast: admin,
			for: "people",
			gives: ["read", "configure", "refresh", "startSignIn", "finishSignIn"],
		},
	},
});
export const MailboxId = str<IdOf<typeof Mailbox>>();
