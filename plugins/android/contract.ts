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
			"The tunnel is private to Pi. Use Native for device checks. The embedded web UI needs a LAN address reachable from your browser.",
		manage: "Manage the phone, read content and send SMS",
		host: "Phone address",
		hostHint:
			"Use chisel for the server tunnel (18443), or enter the phone’s private IPv4 address on this LAN (8443).",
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
		test: "Refresh",
		rejected: "PlainApp rejected the request. Check the phone’s permissions and API version.",
		tunnel: "Test and switch to Chisel",
		tunnelHint:
			"Uses the saved phone certificate and credentials. Switches Native to the local tunnel only after a successful check. PlainApp’s browser tab needs LAN mode.",
		remove: "Disconnect",
		question: "Disconnect this phone?",
		forget: "Remove this client ID and token from Pi’s vault. To revoke the token, also delete it in PlainApp.",
		device: (name: string, ms: number) => `${name} · ${ms} ms`,
		access: (items: string) => `Allowed in PlainApp: ${items || "—"}`,
		features: (items: string) => `Supported: ${items || "—"}`,
		battery: (level: string, space: string) => `Battery ${level} · ${space} free`,
		invalid: "Check the address, certificate fingerprint and PlainApp credentials.",
		pinWrong: "The phone certificate does not match. No credentials were sent.",
		offline: "Could not reach PlainApp. Check the network, HTTPS address and tunnel.",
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
export const Photo = obj({
	id: str(),
	title: str(),
	path: str(),
	size: Long,
	takenAt: union([str(), nul()]),
	updatedAt: str(),
});
export type Photo = Static<typeof Photo>;
export const Thread = obj({
	id: str(),
	address: str(),
	addresses: arr(str()),
	snippet: str(),
	lastMessageAt: str(),
	messageCount: int(),
	read: bool(),
});
export type Thread = Static<typeof Thread>;
export const Conversations = arr(Thread);
export const Texts = arr(
	obj({ id: str(), address: str(), threadId: str(), body: str(), sentAt: str(), type: str(), isMms: bool() }),
);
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
export const Device = android.thing("device", {
	version: 14,
	make: { atLeast: admin, for: "people" },
	input: obj({}),
	state: { connection: Summary },
	methods: {
		save: method(
			obj({
				host: str({ max: 32 }),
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
		photos: method(obj({ offset: Offset }), obj({ items: arr(Photo), more: bool(), thumbs: arr(str()) })),
		preview: method(obj({ id: str({ min: 1, max: 256 }) }), str()),
		threads: method(obj({ offset: Offset }), Conversations),
		texts: method(obj({ id: str({ max: 22 }), offset: Offset }), Texts),
		sims: method(obj({}), Sims),
		sendSms: method(Outgoing, obj({ requiresConfirmation: bool() })),
		media: method(obj({ kind: MediaKind, offset: Offset }), Media),
		cards: method(obj({ kind: Book, offset: Offset, query: str({ max: 100 }) }), arr(Card)),
		clipboard: method(obj({ text: str({ min: 1, max: 8192 }) }), bool()),
		dialer: method(obj({ number: str({ min: 1, max: 24 }) }), bool()),
		switchToTunnel: method(obj({}), Status),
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
				"texts",
				"sims",
				"sendSms",
				"media",
				"cards",
				"clipboard",
				"dialer",
				"switchToTunnel",
				"disconnect",
			],
		},
	},
});
