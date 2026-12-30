import {
	admin,
	arr,
	bool,
	editor,
	type IdOf,
	lit,
	map,
	method,
	num,
	obj,
	oneOf,
	opt,
	participant,
	type Static,
	str,
	ThingId,
	union,
	unknown,
	viewer,
} from "@earendil-works/pi-roam/v1";
import { AttemptId } from "@earendil-works/pi-roam/v1/auth";
import { messages } from "./messages.ts";
import { googlePlugin } from "./plugin.ts";
import { ACCESS_NAMES, NEW_TYPES, SERVICE_NAMES } from "./services.ts";

export const DriveView = googlePlugin.view("drive");

const AccessName = oneOf(...ACCESS_NAMES);
const ServiceName = oneOf(...SERVICE_NAMES);

/** Google wants a client for agents alone, and another one for what people do themselves. */
export const Use = oneOf("agents", "view");
export type Use = Static<typeof Use>;

/** The OAuth clients this Pi signs in with, for all accounts: the one for agents, and the Drive view's. */
export const ClientKind = googlePlugin.thing("client", {
	version: 1,
	state: { client: str(), view: str() },
	methods: { setClient: method(obj({ file: str({ max: 10_000 }), use: Use }), obj({ error: str() })) },
	ticks: {
		read: { label: messages.message("read"), atLeast: viewer, gives: ["client", "view"] },
		manage: { label: messages.message("manage"), atLeast: admin, for: "people", gives: ["read", "setClient"] },
	},
	seed: { name: "Google sign-in", input: {} },
});

const Info = obj({
	email: str(),
	access: arr(AccessName),
	/** What agents have. `expired`: Google no longer accepts the sign-in. */
	status: oneOf("new", "connected", "expired"),
	/** What the Drive view has for itself; `off`: this Pi has no client for it, so it makes do with what agents have. */
	view: oneOf("off", "new", "connected", "expired"),
	/** The Pi's sign-in clients, and whether the one for agents is set up. */
	client: ThingId,
	ready: bool(),
});
export type Info = Static<typeof Info>;

const File = obj({
	id: str(),
	title: str(),
	mimeType: str(),
	/** Empty, or 0, where Google doesn't say: a shared drive, a file whose folder isn't shared too. */
	parentId: str(),
	owner: str(),
	modified: str(),
	size: num(),
	/** The ID of the shortcut it is listed by, whose name and folder these are; the ID and type are its target's. */
	shortcut: str(),
});
export type File = Static<typeof File>;

/** Google's question to a person, as it sent it. */
const Question = obj({
	key: str(),
	field: str(),
	message: str(),
	title: str(),
	choices: arr(obj({ value: str(), label: str() })),
	state: str(),
});
/** `choice` is empty for a no. */
const Answer = obj({ key: str(), field: str(), state: str(), choice: str() });
export type Answer = Static<typeof Answer>;
const Failed = obj({ kind: lit("failed"), text: str() });
const Ask = obj({ kind: lit("ask"), question: Question });
const Round = union([obj({ kind: lit("done"), value: unknown() }), Ask, Failed]);

const Tool = obj({
	service: ServiceName,
	name: str(),
	description: str(),
	/** Its parameters as JSON Schema, as text. */
	schema: str(),
	reads: bool(),
});
const Call = obj({ service: ServiceName, tool: str(), args: map(unknown()), answer: opt(Answer) });

/** A file from the person's computer. */
const Upload = obj({
	title: str({ max: 500 }),
	mimeType: str({ max: 200 }),
	folder: str({ max: 200 }),
	size: num(),
	answer: opt(Answer),
});
/** What the upload's address answers. */
export type Uploaded = { readonly kind: "file"; readonly file: File } | Static<typeof Ask> | Static<typeof Failed>;
export const UPLOAD_PATH = googlePlugin.route("upload");
/** Where Google sends the browser between two sign-ins in a row. The first one's client has it registered. */
export const NEXT_PATH = googlePlugin.route("next");

export { DRIVES, SHARED } from "./services.ts";

export const AccountKind = googlePlugin.thing("account", {
	version: 1,
	make: { atLeast: admin, for: "people" },
	/** `tools`: what agents get with this account's access, as Google describes it now. */
	state: { info: Info, tools: arr(Tool) },
	methods: {
		browse: method(
			obj({ folder: str({ max: 200 }), answer: opt(Answer) }),
			union([obj({ kind: lit("files"), files: arr(File), more: bool() }), Ask, Failed]),
		),
		find: method(
			obj({ id: str({ max: 200 }), answer: opt(Answer) }),
			union([obj({ kind: lit("file"), file: File }), Ask, Failed]),
		),
		create: method(
			obj({ type: oneOf(...NEW_TYPES), title: str({ max: 500 }), folder: str({ max: 200 }), answer: opt(Answer) }),
			union([obj({ kind: lit("file"), file: File }), Ask, Failed]),
		),
		/** `id`: the entry's own, a shortcut's and not its target's. */
		alter: method(
			obj({
				id: str({ min: 1, max: 200 }),
				how: union([
					obj({ kind: lit("rename"), title: str({ min: 1, max: 500 }) }),
					obj({ kind: lit("move"), folder: str({ min: 1, max: 200 }) }),
					obj({ kind: lit("trash") }),
					obj({ kind: lit("restore") }),
				]),
				answer: opt(Answer),
			}),
			union([obj({ kind: lit("done") }), Ask, Failed]),
		),
		copy: method(
			obj({ id: str({ min: 1, max: 200 }), answer: opt(Answer) }),
			union([obj({ kind: lit("file"), file: File }), Ask, Failed]),
		),
		/** Where the page sends a file's bytes, once: they are more than what a call from it may carry. */
		uploadTo: method(Upload, obj({ url: str() })),
		look: method(Call, Round),
		change: method(Call, Round),
		/** `access`: for agents. The Drive view is signed in along with them where it needs it. */
		startSignIn: method(obj({ method: str(), access: arr(AccessName) }), AttemptId),
		finishSignIn: method(obj({ attempt: AttemptId })),
		disconnect: method(obj({})),
	},
	ticks: {
		read: {
			label: messages.message("read"),
			atLeast: viewer,
			gives: ["info", "browse", "find", "tools", "look"],
		},
		write: {
			label: messages.message("write"),
			atLeast: participant,
			gives: ["read", "create", "alter", "copy", "uploadTo", "change"],
		},
		manage: {
			label: messages.message("manage"),
			atLeast: admin,
			for: "people",
			gives: ["write", "startSignIn", "finishSignIn", "disconnect"],
		},
	},
});
export type AccountId = IdOf<typeof AccountKind>;

/** Google wants a person's word before an agent's call goes on. The waiting call learns the answer itself. */
export const Approval = googlePlugin.request("approval", {
	version: 1,
	input: obj({ service: ServiceName, tool: str(), email: str(), question: Question }),
	answer: obj({ choice: str({ max: 200 }) }),
	answeredBy: { atLeast: editor },
	raisedBy: "agents",
	workerRaise: true,
	notice: false,
	title: messages.message("approval"),
	describe: ({ question }) => question.title || question.message,
	waiting: "Waiting for your answer to Google",
});
