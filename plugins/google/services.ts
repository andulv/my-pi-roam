// What a Google account can give: the services with an MCP server, the access a person ticks, and Google's file links.

const SCOPE = "https://www.googleapis.com/auth/";

/** Google requires agents to go through these servers, not its REST APIs (Workspace AI Tools Addendum, 1 Feb 2027). */
export const SERVICES = {
	drive: { title: "Google Drive", url: "https://drivemcp.googleapis.com/mcp/v1" },
	docs: { title: "Google Docs", url: "https://docsmcp.googleapis.com/mcp/v1" },
	sheets: { title: "Google Sheets", url: "https://sheetsmcp.googleapis.com/mcp/v1" },
	slides: { title: "Google Slides", url: "https://slidesmcp.googleapis.com/mcp/v1" },
} as const;
export type Service = keyof typeof SERVICES;
export const SERVICE_NAMES = Object.keys(SERVICES) as Service[];

/** `organize` is off unless ticked: without it Drive lets Pi change only the files Pi made. */
export const ACCESS = {
	drive: [`${SCOPE}drive.readonly`, `${SCOPE}drive.file`],
	docs: [`${SCOPE}documents`],
	sheets: [`${SCOPE}spreadsheets`],
	slides: [`${SCOPE}presentations`],
	organize: [`${SCOPE}drive`],
} as const;
export type Access = keyof typeof ACCESS;
export const ACCESS_NAMES = Object.keys(ACCESS) as Access[];

export const scopesFor = (access: readonly Access[]): string[] => [
	"openid",
	"email",
	...new Set(access.flatMap((one) => ACCESS[one])),
];
/** The Drive view's own: all of a person's Drive, as at Google. */
export const VIEW_SCOPE = `${SCOPE}drive`;

/** What Google granted, which can be less than was asked: people may untick a scope on its page. */
export const accessIn = (scopes: readonly string[]): Access[] =>
	ACCESS_NAMES.filter((one) => ACCESS[one].every((scope) => scopes.includes(scope)));

/** What an account is called until it is connected, and named after its address. */
export const UNNAMED = "Google account";

const NATIVE = "application/vnd.google-apps.";
export const FOLDER = `${NATIVE}folder`;
/** Places in the tree that are no folder of their own. */
export const SHARED = "shared";
export const DRIVES = "drives";

/** Google sorts by date or relevance only: folders first here, then by name. */
export const byName = (a: { mimeType: string; title: string }, b: { mimeType: string; title: string }) =>
	Number(b.mimeType === FOLDER) - Number(a.mimeType === FOLDER) ||
	a.title.localeCompare(b.title, undefined, { numeric: true, sensitivity: "base" });

/** What Google makes empty. */
export const NEW_TYPES = ["folder", "document", "spreadsheet", "presentation", "form"] as const;
export type NewType = (typeof NEW_TYPES)[number];
export const mimeOf = (type: NewType) => `${NATIVE}${type}`;

/** The largest file sent to Google or fetched from it: it travels as text in one message. */
export const FILE_MAX = 8 * 1024 * 1024;

/** The editor of each native type, as its address names it. */
const EDITORS: Readonly<Record<string, string>> = {
	document: "document",
	spreadsheet: "spreadsheets",
	presentation: "presentation",
	form: "forms",
	drawing: "drawings",
};

/** Google's pages for what is no folder of its own (`PLACES`). */
const PLACE_PAGES: Readonly<Record<string, string>> = {
	root: "my-drive",
	shared: "shared-with-me",
	drives: "shared-drives",
};

/** The file's own page at Google; `frame`: the one that shows in a frame, none for a folder. */
export function linkTo({ id, mimeType }: { id: string; mimeType: string }, email = "", frame = false): string {
	const user = email ? `?authuser=${encodeURIComponent(email)}` : "";
	const place = Object.hasOwn(PLACE_PAGES, id) ? PLACE_PAGES[id] : undefined;
	if (place) return `https://drive.google.com/drive/${place}${user}`;
	if (mimeType === FOLDER) return frame ? "" : `https://drive.google.com/drive/folders/${id}${user}`;
	const editor = mimeType.startsWith(NATIVE) ? EDITORS[mimeType.slice(NATIVE.length)] : undefined;
	return editor
		? `https://docs.google.com/${editor}/d/${id}/edit${user}`
		: `https://drive.google.com/file/d/${id}/${frame ? "preview" : "view"}${user}`;
}

/** The place a pasted address names, such as Shared with me; Google puts `u/<number>` in for a second account. */
export function readPlace(text: string): string | undefined {
	const url = URL.parse(text.trim());
	if (url?.origin !== "https://drive.google.com") return undefined;
	const page = /^\/drive\/(?:u\/\d+\/)?([a-z-]+)\/?$/.exec(url.pathname)?.[1];
	return Object.keys(PLACE_PAGES).find((id) => PLACE_PAGES[id] === page);
}

/** Where the browser gets a copy of the file, Google's own types as Office files; empty for what has none. */
export function downloadOf({ id, mimeType }: { id: string; mimeType: string }, email: string): string {
	const user = `authuser=${encodeURIComponent(email)}`;
	if (!mimeType.startsWith(NATIVE)) return `https://drive.google.com/uc?export=download&id=${id}&${user}`;
	const type = mimeType.slice(NATIVE.length);
	if (type === "document") return `https://docs.google.com/document/d/${id}/export?format=docx&${user}`;
	if (type === "spreadsheet") return `https://docs.google.com/spreadsheets/d/${id}/export?format=xlsx&${user}`;
	return type === "presentation" ? `https://docs.google.com/presentation/d/${id}/export/pptx?${user}` : "";
}

const ID = /^[\w-]{10,}$/;
/** The file a pasted address or ID names. An address of an editor says its type too. */
export function readLink(text: string): { id: string; mimeType: string } | undefined {
	const given = text.trim();
	if (ID.test(given)) return { id: given, mimeType: "" };
	const url = URL.parse(given);
	if (url?.protocol !== "https:" || !/^(docs|drive)\.google\.com$/.test(url.hostname)) return undefined;
	const id = /\/(?:d|folders)\/([\w-]{10,})/.exec(url.pathname)?.[1] ?? url.searchParams.get("id") ?? "";
	if (!ID.test(id)) return undefined;
	if (url.pathname.includes("/folders/")) return { id, mimeType: FOLDER };
	const editor = url.pathname.split("/")[1];
	const type = Object.keys(EDITORS).find((one) => EDITORS[one] === editor);
	return { id, mimeType: type ? NATIVE + type : "" };
}
