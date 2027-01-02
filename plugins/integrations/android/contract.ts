import {
	admin,
	arr,
	bool,
	bytes,
	int,
	lit,
	method,
	nul,
	obj,
	type Static,
	str,
	union,
} from "@earendil-works/pi-roam/v1";
import { android } from "./plugin.ts";
export const framePath = android.route("plainapp");
export const AndroidView = android.view("phone");
export const messages = android.messages({
	en: {
		title: "Android device",
		settings: "Device settings",
		browser: "PlainApp",
		native: "Native",
		reload: "Reload PlainApp",
		separate: "Open PlainApp in a new browser tab",
		notSet: "Connect a phone in Device settings to use PlainApp here.",
		privateTunnel:
			"The tunnel is private to Pi. Use Native to access the phone. The embedded web UI needs a LAN address reachable from your browser.",
		manage: "Manage the phone, read content and send SMS",
		transport: "Connection",
		lan: "Local network (LAN)",
		chisel: "Chisel",
		host: "Phone address",
		hostHint: "Enter a private IPv4 address, hostname (default port 8443) or HTTPS URL with the phone’s port.",
		chooseForward: "Choose a connection",
		forward: "Chisel connection",
		refresh: "Refresh connections",
		offlineLabel: "offline",
		chiselMissing: "Chisel is not installed. Use LAN or ask a Pi administrator to install Chisel.",
		chiselUnavailable: "Chisel is disabled or unavailable. Check the plugin in Pi settings.",
		noForwards:
			"No Chisel connections available here. Create and pair a Chisel connection in Global or this project.",
		forwardMissing:
			"The selected Chisel connection was removed or is not available to you here. Choose another in Device settings.",
		forwardOffline: "The selected Chisel connection is offline. Check its settings.",
		noRoute: "Choose a connection in Device settings to use the saved phone credentials.",
		lanOnly: "The LAN address must resolve to a private IPv4 address on Pi.",
		pin: "Phone certificate · SHA-256",
		pinHint: "Use the verified PlainApp HTTPS fingerprint, not the Chisel key. Colons are optional.",
		id: "Client ID",
		secret: "API token or PlainApp cURL example",
		hint: "In PlainApp → Connections → API Tokens, create a dedicated token. Paste the cURL example below and leave Client ID empty, or enter both values separately. Only the two headers are read. No command is run.",
		privacy:
			"Human administrators can browse your phone and send SMS with this connection. Allow only the features you need in PlainApp.",
		linked: (address: string) => `Paired with ${address} · credentials in Pi’s vault`,
		empty: "No phone connected",
		save: "Test and save",
		replace: "Test and replace",
		rejected: "PlainApp rejected the request. Check the phone’s permissions and API version.",
		switch: "Test and switch connection",
		reuse: "Leave the client ID and token blank to switch connections using the saved credentials and certificate.",
		remove: "Disconnect",
		question: "Disconnect this phone?",
		forget: "Remove this client ID and token from Pi’s vault. To revoke the token, also delete it in PlainApp.",
		invalid: "Check the address, certificate fingerprint and PlainApp credentials.",
		pinWrong: "The phone certificate does not match. No credentials were sent.",
		offline: "Could not reach PlainApp. Check the network, HTTPS address and tunnel.",
		resourceDenied:
			"PlainApp refused this file or preview. The item may no longer be available. Check media access on the phone.",
		denied: "PlainApp refused access. Check the token, matching client ID and phone permissions.",
		tooLarge: "This file is too large. Downloads are limited to 12 MiB.",
		badSms: "Enter one phone number and a text message.",
		uncertain: "No SMS receipt. Check your phone before trying again; the message may already have been sent.",
		badReply: "Unexpected PlainApp response. Check the app version and API permissions.",
		missing: "No credentials saved. Connect the phone first.",
	},
});
export const Long = union([int(), str({ max: 22 })]);
export const DeviceInfo = obj({
	manufacturer: str(),
	model: str(),
	osName: str(),
	osVersion: str(),
	appVersion: str(),
	totalStorage: Long,
	totalMemory: Long,
});
export const DeviceStatus = obj({
	batteryLevel: union([int(), nul()]),
	charging: bool(),
	storageAvailable: Long,
	memoryAvailable: union([Long, nul()]),
	uptimeSec: Long,
});
export const Features = arr(str({ max: 64 }));
export const categories = [
	["Photos", "image", "IMAGES"],
	["Videos", "video", "VIDEOS"],
	["Audio", "audio", "AUDIO"],
	["Documents", "doc", "DOCS"],
	["Apps", "package", "APPS"],
	["Contacts", "contact", "CONTACTS"],
	["Messages", "sms", "SMS"],
	["Calls", "call", "CALLS"],
	["Notes", "note", ""],
	["Feed entries", "feedEntry", ""],
] as const;
export const Status = obj({
	name: str(),
	ms: int(),
	features: Features,
	access: Features,
	info: DeviceInfo,
	health: DeviceStatus,
});
export const Counts = arr(obj({ label: str(), count: int() }));
export type Status = Static<typeof Status>;
export const Summary = union([obj({ host: str(), pin: str() }), nul()]);
export const Offset = int({ min: 0, max: 10000000 });
export const Path = str({ min: 1, max: 4096 });
export const Volumes = arr(obj({ path: str(), name: str(), isAvailable: bool(), driveType: str() }));
export const Entries = arr(obj({ path: str(), name: str(), isDir: bool(), size: Long, updatedAt: str() }));
export const maxDownload = 12 * 1024 * 1024;
export const Albums = arr(obj({ id: str(), name: str(), itemCount: int() }));
export const PhotoFilter = obj({
	query: str({ max: 160 }),
	album: str({ max: 256 }),
	sort: union([
		lit("TAKEN_AT_DESC"),
		lit("UPDATED_AT_DESC"),
		lit("UPDATED_AT_ASC"),
		lit("NAME_ASC"),
		lit("NAME_DESC"),
		lit("SIZE_ASC"),
		lit("SIZE_DESC"),
	]),
});
export type PhotoFilter = Static<typeof PhotoFilter>;
export const Photo = obj({
	createdAt: str(),
	bucketId: str(),
	id: str(),
	title: str(),
	path: str(),
	size: Long,
	takenAt: union([str(), nul()]),
	updatedAt: str(),
});
export type Photo = Static<typeof Photo>;
export const Correspondents = arr(obj({ id: str(), name: str(), numbers: arr(str()) }));
export type Correspondents = Static<typeof Correspondents>;
export const Thread = obj({
	id: str(),
	address: str(),
	addresses: arr(str()),
	lastMessageAt: str(),
	messageCount: int(),
	read: bool(),
});
export type Thread = Static<typeof Thread>;
export const chatPageSize = 12;
export const Conversations = arr(Thread);
export const Texts = arr(
	obj({ id: str(), address: str(), threadId: str(), body: str(), sentAt: str(), type: str(), isMms: bool() }),
);
export const SmsBox = union([lit("INBOX"), lit("SENT"), lit("DRAFT"), lit("TRASH")]);
export type SmsBox = Static<typeof SmsBox>;
export const SmsPage = obj({ items: Texts, total: int({ min: 0 }) });
export const Sims = arr(obj({ label: str(), subscriptionId: int() }));
export const Outgoing = obj({
	number: str({ min: 1, max: 24 }),
	body: str({ min: 1, max: 1600 }),
	subscriptionId: union([int({ min: 0 }), nul()]),
	requestId: str({ min: 36, max: 36 }),
});
export type Outgoing = Static<typeof Outgoing>;
export const MediaKind = union([lit("Videos"), lit("Audio"), lit("Documents")]);
export type MediaKind = Static<typeof MediaKind>;
export const Media = arr(obj({ id: str(), title: str(), path: str(), size: Long, updatedAt: str() }));
export const Book = union([lit("Apps"), lit("Feed entries"), lit("Notes"), lit("Contacts"), lit("Calls")]);
export type Book = Static<typeof Book>;
export const Card = obj({ id: str(), title: str(), subtitle: str(), detail: str(), date: str(), numbers: arr(str()) });
export type Card = Static<typeof Card>;
export const clipPageSize = 20;
export const Clip = obj({ id: str(), text: str(), sensitive: bool(), createdAt: str() });
export type Clip = Static<typeof Clip>;
export const ClipboardPage = obj({ items: arr(Clip, { max: clipPageSize }), total: int({ min: 0 }) });
const Address = str({ min: 1, max: 300 });
export const Choices = obj({
	provider: union([lit("missing"), lit("unavailable"), lit("ready")]),
	items: arr(obj({ id: str(), name: str(), port: int(), online: bool() })),
});
export type Choices = Static<typeof Choices>;
export const Device = android.thing("device", {
	version: 20,
	make: { atLeast: admin, for: "people" },
	input: obj({}),
	state: { connection: Summary },
	methods: {
		save: method(
			obj({
				host: Address,
				pin: str({ max: 100 }),
				clientId: str({ max: 128 }),
				token: str({ max: 2048 }),
			}),
			Status,
		),
		check: method(obj({}), Status),
		counts: method(obj({}), Counts),
		volumes: method(obj({}), Volumes),
		files: method(obj({ root: Path, offset: Offset, recent: bool() }), Entries),
		download: method(obj({ path: Path }), bytes({ max: maxDownload })),
		photos: method(
			obj({ offset: Offset, filter: PhotoFilter }),
			obj({ items: arr(Photo), total: int(), thumbs: arr(str()) }),
		),
		preview: method(obj({ id: str({ min: 1, max: 256 }) }), str()),
		smsContacts: method(obj({}), Correspondents),
		threads: method(obj({ offset: Offset, archived: bool() }), Conversations),
		recentTexts: method(obj({ ids: arr(str({ max: 22 }), { min: 1, max: chatPageSize }), archived: bool() }), Texts),
		smsPage: method(obj({ box: SmsBox, offset: Offset }), SmsPage),
		texts: method(obj({ id: str({ max: 22 }), offset: Offset, archived: bool() }), Texts),
		sims: method(obj({}), Sims),
		sendSms: method(Outgoing, obj({ requiresConfirmation: bool() })),
		media: method(obj({ kind: MediaKind, offset: Offset }), Media),
		cards: method(obj({ kind: Book, offset: Offset, query: str({ max: 100 }) }), arr(Card)),
		clipboardHistory: method(obj({ offset: Offset }), ClipboardPage),
		clipboard: method(obj({ text: str({ min: 1, max: 8192 }) }), bool()),
		dialer: method(obj({ number: str({ min: 1, max: 24 }) }), bool()),
		albums: method(obj({}), Albums),
		switchConnection: method(obj({ host: Address }), Status),
		tunnels: method(obj({}), Choices),
		browser: method(obj({}), str()),
		disconnect: method(),
	},
	ticks: {
		manage: {
			label: messages.message("manage"),
			for: "people",
			atLeast: admin,
			gives: [
				"connection",
				"save",
				"check",
				"counts",
				"volumes",
				"files",
				"download",
				"photos",
				"preview",
				"threads",
				"smsPage",
				"texts",
				"sims",
				"sendSms",
				"media",
				"cards",
				"clipboardHistory",
				"clipboard",
				"dialer",
				"albums",
				"switchConnection",
				"tunnels",
				"browser",
				"disconnect",
			],
		},
	},
});
