import {
	admin,
	arr,
	bool,
	bytes,
	editor,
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
export const pageSize = 40;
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
const Transfer = obj({
	uploaded: int(),
	flags: int(),
	received: int(),
	boxes: int(),
	stage: oneOf("Checking folders", "Updating flags", "Uploading", "Downloading", "Finishing sync"),
});
export type Transfer = Static<typeof Transfer>;
const Progress = obj({
	transfer: opt(Transfer),
	seconds: int(),
	quiet: int(),
	downloaded: int(),
	folders: int(),
	measured: bool(),
	processed: int(),
	total: int(),
});
export type Progress = Static<typeof Progress>;
export const Change = obj({
	action: oneOf("move", "trash", "create_folder", "read"),
	from: str(),
	to: str(),
	count: int(),
});
export type Change = Static<typeof Change>;
const folderName = str({ min: 1, max: 1024 });
export const CreateArgs = { folder: folderName };
export const TrashArgs = { from: folderName, messages: arr(str({ min: 1, max: 4096 }), { min: 1, max: 100 }) };
export const MoveArgs = { ...TrashArgs, to: folderName };
export const EditResult = obj({
	changed: int(),
	failed: arr(obj({ id: str(), error: str() })),
	pending: int(),
	error: str(),
});
export type EditResult = Static<typeof EditResult>;
export const Summary = obj({
	agentDrafts: opt(bool()),
	progress: opt(Progress),
	organizing: bool(),
	trashFolder: str(),
	pending: int(),
	phase: str(),
	last: str(),
	error: str(),
});
export const Sending = obj({
	host: str({ max: 253 }),
	port: int({ min: 1, max: 65535 }),
	sentFolder: str({ max: 1024 }),
});
export type Sending = Static<typeof Sending>;
export const Submission = oneOf("submitting", "accepted", "unknown");
export type Submission = Static<typeof Submission>;
const Status = obj({
	sending: opt(Sending),
	smtpConsent: opt(bool()),
	agentDrafts: opt(bool()),
	draftVersion: opt(int()),
	draftFolder: opt(str()),
	syncSoon: opt(bool()),
	organizing: bool(),
	trashFolder: str(),
	changes: arr(Change),
	revision: int(),
	progress: opt(Progress),
	...Account,
	microsoft: bool(),
	gmail: opt(oneOf("oauth", "password")),
	registration: opt(str()),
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
export const Folders = obj({ folders: arr(Folder), error: str() });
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
	replyTo: opt(str()),
	references: opt(arr(str())),
	unread: opt(bool()),
	id: str(),
	subject: str(),
	from: str(),
	to: str(),
	cc: str(),
	date: int(),
	plain: str(),
	html: str(),
	files: arr(obj({ part: int(), name: str(), size: int(), mime: opt(str()), cid: opt(str()) })),
});
export type Letter = Static<typeof Letter>;
export const MicrosoftApp = mailPlugin.thing("microsoft", {
	version: 1,
	seed: { name: "Microsoft Mail sign-in", input: {} },
	state: { client: str() },
	methods: {
		startCheck: method(obj({ id: str({ max: 64 }) }), AttemptId),
		setClient: method(
			obj({ attempt: AttemptId, id: str({ max: 64 }), secret: bytes({ max: 4096 }) }),
			obj({ error: str() }),
		),
	},
	ticks: {
		read: { label: messages.message("clientRead"), atLeast: viewer, gives: ["client"] },
		manage: {
			label: messages.message("clientManage"),
			atLeast: admin,
			for: "people",
			gives: ["read", "startCheck", "setClient"],
		},
	},
});
const management = [
	"organize",
	"setOrganizing",
	"configure",
	"refresh",
	"googleRegistrations",
	"startSignIn",
	"finishSignIn",
] as const;
const MailboxV2 = mailPlugin.thing("mailbox", {
	version: 2,
	make: { atLeast: admin },
	state: { ready: bool() },
	methods: {
		status: method(obj({}), Status),
		configure: method(obj({ ...Account, password: str({ max: 1024 }) }), obj({ error: str() })),
		googleRegistrations: method(
			obj({}),
			obj({
				available: bool(),
				choices: arr(obj({ id: str(), name: str(), clientId: str(), web: bool() })),
				error: str(),
			}),
		),
		startSignIn: method(
			obj({
				method: str(),
				smtp: opt(bool()),
				registration: opt(str({ max: 128 })),
				user: Account.user,
				email: Account.email,
				minutes: Account.minutes,
			}),
			AttemptId,
		),
		finishSignIn: method(obj({ attempt: AttemptId }), obj({ error: str() })),
		refresh: method(obj({}), obj({ error: str() })),
		run: method(obj({ command: oneOf(...Commands), args: Args }), Output),
		folders: method(obj({}), Folders),
		setOrganizing: method(obj({ enabled: bool(), trashFolder: str({ max: 1024 }) }), obj({ error: str() })),
		create_folder: method(obj(CreateArgs), EditResult),
		mark_read: method(obj({ messages: TrashArgs.messages }), EditResult),
		move_folder: method(obj({ from: folderName, parent: str({ max: 1024 }) }), obj({ to: str(), error: str() })),
		move: method(obj(MoveArgs), EditResult),
		trash: method(obj(TrashArgs), EditResult),
		list: method(
			obj({
				folder: str({ max: 1024 }),
				query: str({ max: 4096 }),
				threads: bool(),
				offset: int({ min: 0, max: 10000000 }),
			}),
			obj({ rows: arr(Row), total: int({ min: 0 }), more: bool(), error: str() }),
		),
		replyReferences: method(obj({ id: str({ max: 4096 }) }), obj({ references: arr(str()), error: str() })),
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
			gives: ["ready", "status", "run", "folders", "list", "openMail", "replyReferences", "download"],
		},
		organize: {
			label: messages.message("organize"),
			atLeast: editor,
			gives: ["read", "create_folder", "move", "trash", "mark_read", "move_folder"],
		},
		manage: {
			label: messages.message("manage"),
			atLeast: admin,
			for: "people",
			gives: management,
		},
	},
});
// A working copy may have incomplete addresses. Locked forwards keep the original letter intact.
export const Draft = obj({
	mode: oneOf("new", "reply", "replyAll", "forward"),
	from: str(),
	to: arr(str()),
	cc: arr(str()),
	bcc: arr(str()),
	subject: str(),
	inReplyTo: opt(str()),
	references: opt(arr(str())),
	body: opt(str()),
	forwarded: opt(Letter),
	omittedFiles: opt(int({ min: 0 })),
});
export type Draft = Static<typeof Draft>;
const id = str({ max: 36 });
const revision = int({ min: 0, max: Number.MAX_SAFE_INTEGER });
const DraftState = oneOf("pending", "synced", "conflict", "paused");
export type DraftState = Static<typeof DraftState>;
const sharing = { submission: opt(Submission), shared: opt(bool()), agentCreated: opt(bool()) };
const DraftRow = obj({
	...sharing,
	id,
	revision,
	state: opt(DraftState),
	messageIds: opt(arr(str())),
	updated: int(),
	subject: str(),
	to: arr(str()),
});
export type DraftRow = Static<typeof DraftRow>;
const MailboxV3 = MailboxV2.evolve(
	(e) =>
		e
			.addMethod("listDrafts", obj({}), obj({ drafts: arr(DraftRow), error: str() }))
			.addMethod(
				"loadDraft",
				obj({ id }),
				obj({ ...sharing, draft: opt(Draft), revision, state: opt(DraftState), error: str() }),
			)
			.addMethod(
				"saveDraft",
				obj({ id, revision, draft: Draft }),
				obj({ ...sharing, revision, state: opt(DraftState), error: str() }),
			)
			.addMethod("discardDraft", obj({ id, revision }), obj({ error: str() }))
			.addTick("compose", {
				label: messages.message("composeMail"),
				gives: ["read", "listDrafts", "loadDraft", "saveDraft", "discardDraft"],
			})
			.changeTick("manage", { gives: [...management, "compose"] }),
	{ for: { compose: "people" }, atLeast: { compose: editor } },
);
const MailboxV4 = MailboxV3.evolve((e) =>
	e
		.addMethod("setDrafts", obj({ draftFolder: str({ max: 1024 }) }), obj({ error: str() }))
		.changeTick("manage", { gives: [...management, "compose", "setDrafts"] }),
);
// Worker methods deliberately do not accept a sender, reply headers, a
// raw Letter, attachments, sharing permissions or changes to sync settings.
const addresses = arr(str({ max: 2048 }), { max: 100 });
const content = str({ max: 512 * 1024 });
export const NewDraftFields = {
	to: opt(addresses),
	cc: opt(addresses),
	bcc: opt(addresses),
	subject: opt(str({ max: 4096 })),
	text: opt(content),
	html: opt(content),
};
export const ReplyDraftFields = {
	messageId: str({ min: 1, max: 4096 }),
	replyAll: opt(bool()),
	text: opt(content),
	html: opt(content),
};
const patch = { ...NewDraftFields, find: opt(content), replace: opt(content) };
const DraftPatch = obj(patch);
export type DraftPatch = Static<typeof DraftPatch>;
export const UpdateDraftFields = { id, revision: int({ min: 1, max: Number.MAX_SAFE_INTEGER }), ...patch };
export const DraftId = id;
export const AgentResult = obj({ id: opt(id), revision: opt(revision), state: opt(DraftState), error: str() });
export const AgentListing = obj({ drafts: arr(DraftRow), error: str() });
export const AgentContent = obj({
	draft: opt(
		obj({
			id,
			revision,
			mode: str(),
			from: str(),
			to: arr(str()),
			cc: arr(str()),
			bcc: arr(str()),
			subject: str(),
			text: str(),
			html: str(),
			inReplyTo: opt(str()),
			lockedForward: bool(),
			omittedFiles: int(),
			state: opt(DraftState),
		}),
	),
	error: str(),
});
const MailboxV5 = MailboxV4.evolve(
	(e) =>
		e
			.addMethod("setAgentDrafts", obj({ enabled: bool() }), obj({ error: str() }))
			.addMethod("shareDraft", obj({ id, revision, shared: bool() }), obj({ error: str() }))
			.addMethod("agentListDrafts", obj({}), AgentListing)
			.addMethod("agentGetDraft", obj({ id }), AgentContent)
			.addMethod("agentCreateDraft", obj(NewDraftFields), AgentResult)
			.addMethod("agentReplyDraft", obj(ReplyDraftFields), AgentResult)
			.addMethod("agentUpdateDraft", obj(UpdateDraftFields), AgentResult)
			.addTick("agentCompose", {
				label: messages.message("agentCompose"),
				gives: [
					"read",
					"agentListDrafts",
					"agentGetDraft",
					"agentCreateDraft",
					"agentReplyDraft",
					"agentUpdateDraft",
				],
			})
			.changeTick("compose", {
				gives: ["read", "listDrafts", "loadDraft", "saveDraft", "discardDraft", "shareDraft"],
			})
			.changeTick("manage", { gives: [...management, "compose", "setDrafts", "setAgentDrafts"] }),
	{ for: { agentCompose: "agents" }, atLeast: { agentCompose: editor } },
);
const SendArgs = obj({ id, revision: int({ min: 1, max: Number.MAX_SAFE_INTEGER }) });
const SendResult = obj({ outcome: oneOf("accepted", "unknown", "rejected", "filed"), error: str() });
export type SendResult = Static<typeof SendResult>;
export const Mailbox = MailboxV5.evolve(
	(e) =>
		e
			.addMethod("testSending", obj({ sending: Sending }), obj({ error: str() }))
			.addMethod("setSending", obj({ sending: opt(Sending) }), obj({ error: str() }))
			.addMethod("sendDraft", SendArgs, SendResult)
			.addMethod("retryFiling", SendArgs, SendResult)
			.addTick("send", { label: messages.message("sendMail"), gives: ["compose", "sendDraft", "retryFiling"] })
			.changeTick("manage", {
				gives: [...management, "compose", "setDrafts", "setAgentDrafts", "testSending", "setSending"],
			}),
	{ for: { send: "people" }, atLeast: { send: admin } },
);
export const MailboxId = str<IdOf<typeof Mailbox>>();
