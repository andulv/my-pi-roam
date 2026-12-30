// What the Drive view does with files, two ways: over the Drive API once the view has a client of its own, and until
// then over Google's MCP server, which asks before each file goes to the trash and can't bring one back.
import { type Answer, DRIVES, type File, SHARED } from "./contract.ts";
import { type Json, records, text } from "./json.ts";
import type { Question, Round } from "./mcp.ts";
import { beginUpload, type Drive, sendBytes } from "./rest.ts";
import { byName, FILE_MAX, FOLDER, mimeOf, type NewType } from "./services.ts";

type Not = { readonly kind: "failed"; readonly text: string } | { readonly kind: "ask"; readonly question: Question };
type One = { readonly kind: "file"; readonly file: File } | Not;
type Listed = { readonly kind: "files"; readonly files: File[]; readonly more: boolean } | Not;
type Done = { readonly kind: "done" } | Not;
export type How =
	| { readonly kind: "rename"; readonly title: string }
	| { readonly kind: "move"; readonly folder: string }
	| { readonly kind: "trash" }
	| { readonly kind: "restore" };
export type Upload = {
	readonly title: string;
	readonly mimeType: string;
	/** Empty for My Drive. */
	readonly folder: string;
	readonly size: number;
};
export type Files = {
	list(folder: string, answer?: Answer): Promise<Listed>;
	find(id: string, answer?: Answer): Promise<One>;
	create(what: { type: NewType; title: string; folder: string }, answer?: Answer): Promise<One>;
	alter(id: string, how: How, answer?: Answer): Promise<Done>;
	copy(id: string, answer?: Answer): Promise<One>;
	upload(what: Upload, bytes: AsyncIterable<Uint8Array>, answer?: Answer): Promise<One>;
};

const PAGES = 10;
const inQuery = (id: string) => id.replace(/[^\w-]/g, "");
/** An entry by its own ID: a shortcut beside its target is another one, and pages can repeat a file. */
const listed = (files: readonly File[], more: boolean): Listed => ({
	kind: "files",
	files: [...new Map(files.map((file) => [file.shortcut || file.id, file])).values()].sort(byName),
	more,
});

// ---- The Drive API

const FIELDS =
	"id,name,mimeType,parents,owners(emailAddress),modifiedTime,size,shortcutDetails(targetId,targetMimeType)";
const fromDrive = (file: Json): File => {
	const target = (file.shortcutDetails ?? {}) as Json;
	return {
		id: text(target.targetId) || text(file.id),
		title: text(file.name),
		mimeType: text(target.targetMimeType) || text(file.mimeType),
		parentId: Array.isArray(file.parents) ? text(file.parents[0]) : "",
		owner: text(records(file.owners)[0]?.emailAddress),
		modified: text(file.modifiedTime),
		size: Number(file.size) || 0,
		shortcut: target.targetId ? text(file.id) : "",
	};
};

/** `token`: one Google takes, for the bytes of an upload. */
export function overDrive(drive: Drive, token: string, signal?: AbortSignal): Files {
	const one = async (asked: Promise<Json>): Promise<One> => ({ kind: "file", file: fromDrive(await asked) });
	const at = (id: string) => `files/${encodeURIComponent(id)}`;
	return {
		list: async (folder) => {
			const drives = folder === DRIVES;
			const files: File[] = [];
			let pageToken = "";
			for (let page = 0; page < PAGES; page++) {
				const found = drives
					? await drive("drives", { query: { pageSize: "100", pageToken } })
					: await drive("files", {
							query: {
								q: `${folder === SHARED ? "sharedWithMe = true" : `'${inQuery(folder)}' in parents`} and trashed = false`,
								fields: `nextPageToken,files(${FIELDS})`,
								pageSize: "1000",
								includeItemsFromAllDrives: "true",
								pageToken,
							},
						});
				files.push(
					...records(drives ? found.drives : found.files).map((file) =>
						drives ? { ...fromDrive(file), mimeType: FOLDER, parentId: DRIVES } : fromDrive(file),
					),
				);
				pageToken = text(found.nextPageToken);
				if (!pageToken) break;
			}
			return listed(files, pageToken !== "");
		},
		find: (id) => one(drive(at(id), { query: { fields: FIELDS } })),
		create: ({ folder, title, type }) =>
			one(
				drive("files", {
					method: "POST",
					query: { fields: FIELDS },
					body: { name: title, mimeType: mimeOf(type), ...(folder ? { parents: [folder] } : {}) },
				}),
			),
		copy: (id) => one(drive(`${at(id)}/copy`, { method: "POST", query: { fields: FIELDS }, body: {} })),
		alter: async (id, how) => {
			const patch = (body: Json, query = {}) =>
				drive(at(id), { method: "PATCH", body, query: { fields: "id", ...query } });
			if (how.kind === "rename") await patch({ name: how.title });
			else if (how.kind === "move") {
				const { parents } = await drive(at(id), { query: { fields: "parents" } });
				const from = Array.isArray(parents) ? parents.map(text).join() : "";
				await patch({}, { addParents: how.folder, removeParents: from });
			} else await patch({ trashed: how.kind === "trash" });
			return { kind: "done" };
		},
		upload: async ({ folder, mimeType, size, title }, bytes) => {
			const about = { name: title, mimeType, ...(folder ? { parents: [folder] } : {}) };
			const to = await beginUpload(token, { about, fields: FIELDS, mimeType, size }, signal);
			return one(sendBytes(to, size, bytes, signal));
		},
	};
}

// ---- Google's MCP server

const fromTool = (value: unknown): File => {
	const file = (value ?? {}) as Json;
	const target = (file.shortcutDetails ?? {}) as Json;
	return {
		id: text(target.targetFileId) || text(file.id),
		title: text(file.title) || text(file.name),
		mimeType: text(target.targetMimeType) || text(file.mimeType),
		parentId: text(file.parentId),
		owner: text(file.owner),
		modified: text(file.modifiedTime),
		size: Number(file.fileSize) || 0,
		shortcut: target.targetFileId ? text(file.id) : "",
	};
};

export function overTools(call: (tool: string, args: Json, answer?: Answer) => Promise<Round>): Files {
	const one = async (asked: Promise<Round>): Promise<One> => {
		const round = await asked;
		return round.kind === "done" ? { kind: "file", file: fromTool(round.value) } : round;
	};
	return {
		list: async (folder, answer) => {
			const drives = folder === DRIVES;
			const files: File[] = [];
			let pageToken = "";
			for (let page = 0; page < PAGES; page++) {
				const query = folder === SHARED ? "sharedWithMe = true" : `parentId = '${inQuery(folder)}'`;
				const round = await call(
					drives ? "list_shared_drives" : "search_files",
					{
						pageSize: 100,
						...(drives ? {} : { query, excludeContentSnippets: true }),
						...(pageToken ? { pageToken } : {}),
					},
					answer,
				);
				if (round.kind !== "done") return round;
				const found = round.value as Json;
				for (const file of records(drives ? found.sharedDrives : found.files))
					files.push(drives ? { ...fromTool(file), mimeType: FOLDER, parentId: DRIVES } : fromTool(file));
				pageToken = text(found.nextPageToken);
				if (!pageToken) break;
			}
			return listed(files, pageToken !== "");
		},
		find: (id, answer) => one(call("get_file_metadata", { fileId: id, excludeContentSnippets: true }, answer)),
		create: ({ folder, title, type }, answer) =>
			one(
				call(
					"create_file",
					{ title, contentMimeType: mimeOf(type), ...(folder ? { parentId: folder } : {}) },
					answer,
				),
			),
		copy: (id, answer) => one(call("copy_file", { fileId: id }, answer)),
		alter: async (id, how, answer) => {
			if (how.kind === "restore") return { kind: "failed", text: "Restore it from the trash at drive.google.com." };
			const round =
				how.kind === "trash"
					? await call("trash_file", { fileId: id }, answer)
					: await call(
							"update_file",
							{ fileId: id, ...(how.kind === "rename" ? { title: how.title } : { parentId: how.folder }) },
							answer,
						);
			return round.kind === "done" ? { kind: "done" } : round;
		},
		upload: async ({ folder, mimeType, size, title }, bytes, answer) => {
			if (size > FILE_MAX) return { kind: "failed", text: "It is over 8 MB. Upload it at drive.google.com." };
			const parts: Uint8Array[] = [];
			for await (const part of bytes) parts.push(part);
			return one(
				call(
					"create_file",
					{
						title,
						contentMimeType: mimeType,
						base64Content: Buffer.concat(parts).toString("base64"),
						// As Drive's own page does: a Word file stays one.
						disableConversionToGoogleType: true,
						...(folder ? { parentId: folder } : {}),
					},
					answer,
				),
			);
		},
	};
}
