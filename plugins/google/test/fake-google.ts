// Google as the plugin meets it: its token endpoint and its MCP servers, in place of `fetch` for Google's hosts. No
// test reaches Google or needs an account.
import type { Json } from "../json.ts";
import { FakeDoc } from "./fake-doc.ts";

export const CLIENT = JSON.stringify({
	installed: { client_id: "pi.apps.googleusercontent.com", client_secret: "s3cret" },
});
/** A web client, for which Google returns to `redirects` only. */
export const webClient = (...redirects: string[]) =>
	JSON.stringify({
		web: { client_id: "old.apps.googleusercontent.com", client_secret: "s3cret", redirect_uris: redirects },
	});
/** My Drive's own ID: a search takes `root` for it, and files name it as their folder. */
export const ROOT = "0AMyDriveRoot0001";
const FOLDER = "application/vnd.google-apps.folder";
const DOC = "application/vnd.google-apps.document";
const str = { type: "string" };
const tool = (name: string, readOnlyHint: boolean, properties: Json, required: string[]) => ({
	name,
	description: `Google's words for ${name}.`,
	inputSchema: { type: "object", properties, required },
	annotations: { readOnlyHint },
});
const TOOLS: Record<string, Json[]> = {
	drive: [
		{
			...tool("search_files", true, { query: str, pageToken: str }, []),
			outputSchema: {
				type: "object",
				properties: { files: { type: "array", items: { $ref: "#/$defs/File" } } },
				$defs: { File: { type: "object", properties: { id: str, title: str } } },
			},
		},
		tool("get_file_metadata", true, { fileId: str }, ["fileId"]),
		tool("list_shared_drives", true, {}, []),
		tool("download_file_content", true, { fileId: str, exportMimeType: str }, ["fileId"]),
		tool("create_file", false, { title: str, contentMimeType: str, parentId: str }, ["title"]),
		tool("share_file", false, { fileId: str, emailAddress: str, role: str }, ["fileId"]),
	],
	docs: [
		tool("read_doc", true, { documentId: str }, ["documentId"]),
		tool("update_doc", false, { documentId: str, requests: { type: "array" } }, ["documentId", "requests"]),
	],
	sheets: [tool("get_values", true, { spreadsheetId: str, range: str }, ["spreadsheetId", "range"])],
	slides: [],
};

type File = {
	id: string;
	title: string;
	mimeType: string;
	parentId: string;
	shortcutDetails?: Json;
	owner?: string;
	modifiedTime?: string;
	/** Google sends numbers as text. */
	fileSize?: string;
};
class Refused extends Error {}

export class FakeGoogle {
	files: File[] = [
		{
			id: "sheet00000001",
			title: "Budget 10",
			mimeType: "application/vnd.google-apps.spreadsheet",
			parentId: ROOT,
		},
		{ id: "sheet00000002", title: "budget 9", mimeType: "application/vnd.google-apps.spreadsheet", parentId: ROOT },
		{ id: "folder0000001", title: "Contracts", mimeType: FOLDER, parentId: ROOT },
		{
			id: "pdf0000000001",
			title: "Lease.pdf",
			mimeType: "application/pdf",
			parentId: "folder0000001",
			owner: "bo@example.com",
			modifiedTime: "2023-12-14T10:00:00Z",
			fileSize: "229000",
		},
		{
			id: "short00000001",
			title: "Plan (shortcut)",
			mimeType: "application/vnd.google-apps.shortcut",
			parentId: ROOT,
			shortcutDetails: { targetFileId: "doc0000000001", targetMimeType: DOC },
		},
	];
	doc = new FakeDoc({ text: "Plan", named: "HEADING_1" }, { text: "We start in March." });
	/** The account a sign-in is for, what its person ticks, and what is accepted now. */
	email = "ann@example.com";
	unticked: string[] = [];
	accepted = new Set<string>();
	revoked = false;
	shared: Json[] = [];
	/** Every request, as `<server> <tool or method>`. */
	log: string[] = [];
	#real = globalThis.fetch;
	#scopes: string[] = [];
	/** Where the last sign-in returns to: Google takes its code only with the same address. */
	#redirect = "";
	#next = 1;

	start(): void {
		globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
			const url = new URL(input instanceof Request ? input.url : input);
			if (!url.hostname.endsWith("googleapis.com")) return this.#real(input, init);
			if (url.hostname === "oauth2.googleapis.com") return this.#token(url.pathname, init?.body as URLSearchParams);
			return this.#mcp(url.hostname.replace("mcp.googleapis.com", ""), init);
		}) as typeof fetch;
	}
	stop(): void {
		globalThis.fetch = this.#real;
	}

	/** What the person's browser does on Google's page: agrees, and is sent back with a code. */
	agree(address: string): string {
		const asked = new URL(address);
		this.#scopes = (asked.searchParams.get("scope") ?? "").split(" ").filter((one) => !this.unticked.includes(one));
		this.#redirect = asked.searchParams.get("redirect_uri") ?? "";
		const back = new URL(this.#redirect);
		back.searchParams.set("state", asked.searchParams.get("state") ?? "");
		back.searchParams.set("code", "c0de");
		return back.href;
	}

	#token(path: string, form: URLSearchParams): Response {
		this.log.push(path === "/revoke" ? "revoke" : String(form.get("grant_type")));
		if (path === "/revoke") return Response.json({});
		if (form.get("client_secret") !== "s3cret") return Response.json({ error: "invalid_client" }, { status: 401 });
		if (this.revoked) return Response.json({ error: "invalid_grant" }, { status: 400 });
		const access = `access-${this.#next++}`;
		this.accepted = new Set([access]);
		const claims = Buffer.from(JSON.stringify({ email: this.email })).toString("base64url");
		const first = form.get("grant_type") === "authorization_code";
		if (first && form.get("redirect_uri") !== this.#redirect)
			return Response.json({ error: "redirect_uri_mismatch" }, { status: 400 });
		return Response.json({
			access_token: access,
			expires_in: 3600,
			...(first ? { refresh_token: "refresh", id_token: `x.${claims}.x`, scope: this.#scopes.join(" ") } : {}),
		});
	}

	async #mcp(service: string, init?: RequestInit): Promise<Response> {
		const { id, method, params } = JSON.parse(String(init?.body));
		this.log.push(`${service} ${params.name ?? method}`);
		const reply = (result: Json) =>
			// Both forms Google may answer in.
			service === "drive"
				? new Response(`data: ${JSON.stringify({ jsonrpc: "2.0", id, result })}\n\n`)
				: Response.json({ jsonrpc: "2.0", id, result });
		const headers = new Headers(init?.headers);
		if (headers.get("mcp-method") !== method || (headers.get("mcp-name") ?? undefined) !== params.name)
			return Response.json(
				{ jsonrpc: "2.0", id, error: { code: -32600, message: "Header mismatch" } },
				{ status: 400 },
			);
		if (method === "tools/list") return reply({ tools: TOOLS[service] });
		const token = headers.get("authorization")?.replace("Bearer ", "") ?? "";
		if (!this.accepted.has(token)) return new Response("", { status: 401 });
		try {
			return reply(this.#call(params));
		} catch (error) {
			if (!(error instanceof Refused)) throw error;
			return reply({ isError: true, content: [{ type: "text", text: error.message }] });
		}
	}

	/** Whether Pi may change files it didn't make: Google wants "Organize Drive" for those. */
	organized = true;
	#own(file: File): File {
		if (!this.organized && !file.id.startsWith("made")) throw new Refused("The app isn't authorized for this file.");
		return file;
	}

	#call({ arguments: args, inputResponses, name, requestState }: Json & { arguments: Json }): Json {
		const fields = (structuredContent: Json) => ({ resultType: "complete", structuredContent });
		const file = () => {
			const found = this.files.find(({ id }) => id === args.fileId);
			if (!found) throw new Refused("File not found.");
			return found;
		};
		switch (name) {
			case "search_files": {
				const asked = /parentId = '(.*)'/.exec(String(args.query))?.[1];
				const parent = asked === "root" ? ROOT : asked;
				const found = this.files.filter(({ parentId }) => parentId === parent);
				// Two pages, as a long folder has.
				return fields(
					args.pageToken ? { files: found.slice(2) } : { files: found.slice(0, 2), nextPageToken: "2" },
				);
			}
			case "list_shared_drives":
				return fields({ sharedDrives: [{ id: "drive00000001", name: "Team" }] });
			case "get_file_metadata":
				return fields(args.fileId === ROOT ? { id: ROOT, title: "My Drive", mimeType: FOLDER } : file());
			case "create_file": {
				const made = {
					id: `made000000${this.#next++}`,
					title: String(args.title),
					mimeType: String(args.contentMimeType),
					parentId: String(args.parentId ?? ROOT),
					owner: "ann@example.com",
					modifiedTime: new Date().toISOString(),
					fileSize: String(Buffer.from(String(args.base64Content ?? ""), "base64").length),
				};
				if (made.title === "refused.txt") throw new Refused("The storage is full.");
				this.files.push(made);
				return fields(made);
			}
			case "update_file": {
				const changed = this.#own(file());
				if (args.title) changed.title = String(args.title);
				if (args.parentId) changed.parentId = String(args.parentId);
				return fields(changed);
			}
			case "copy_file": {
				const { parentId, mimeType, title } = file();
				const made = { id: `made000000${this.#next++}`, title: `Copy of ${title}`, mimeType, parentId };
				this.files.push(made);
				return fields(made);
			}
			case "trash_file":
				this.files.splice(this.files.indexOf(this.#own(file())), 1);
				return fields({});
			case "download_file_content":
				return {
					content: [{ type: "text", text: JSON.stringify({ content: Buffer.from("%PDF").toString("base64") }) }],
				};
			case "read_doc":
				return fields(this.doc.answer());
			case "update_doc": {
				const control = args.writeControl as Json | undefined;
				if (control && control.requiredRevisionId !== `r${this.doc.revision}`)
					throw new Refused("The document changed.");
				this.doc.apply(args.requests as Json[]);
				return fields({ replies: [] });
			}
			case "share_file": {
				const state = `bound to ${JSON.stringify(args)}`;
				const answer = (inputResponses as { approval_choice?: Json } | undefined)?.approval_choice;
				if (!answer || requestState !== state)
					return {
						resultType: "input_required",
						requestState: state,
						inputRequests: {
							approval_choice: {
								method: "elicitation/create",
								params: {
									mode: "form",
									message: `**${file().title}**\nShare with ${args.emailAddress}`,
									requestedSchema: {
										type: "object",
										properties: {
											approval_choice: {
												type: "string",
												title: "Allow Pi to share this file?",
												enum: ["ALLOW_ONCE", "ALLOW_TOOL_ALWAYS", "DENY_ONCE"],
												enumNames: ["Allow once", "Always allow this tool", "Don't allow"],
											},
										},
									},
								},
							},
						},
					};
				const choice = (answer.content as Json | undefined)?.approval_choice;
				if (answer.action !== "accept" || choice === "DENY_ONCE")
					throw new Refused("Action canceled. The user declined the confirmation request.");
				this.shared.push(args);
				return fields({ shareableLink: "https://drive.google.com/x" });
			}
		}
		throw new Refused(`No tool ${name}`);
	}
}
