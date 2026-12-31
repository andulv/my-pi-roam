// Google as the plugin meets it: its token endpoint, its MCP servers and its Drive API, in place of `fetch` for Google's
// hosts. As Google wants it, the MCP servers take the client for agents alone, and the Drive API here only the other.
// No test reaches Google or needs an account.
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import type { Json } from "../json.ts";
import { FakeDoc } from "./fake-doc.ts";

// A local issuer and a matching JWKS, so sign-in goes through the real ID-token verifier.
const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const header = { alg: "RS256", kid: "sample" };
const jwk = { ...publicKey.export({ format: "jwk" }), ...header, use: "sig" };
const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");

export const CLIENT = JSON.stringify({
	installed: { client_id: "pi.apps.googleusercontent.com", client_secret: "s3cret" },
});
/** A web client, for which Google returns to `redirects` only. */
export const webClient = (...redirects: string[]) =>
	JSON.stringify({
		web: { client_id: "old.apps.googleusercontent.com", client_secret: "s3cret", redirect_uris: redirects },
	});
const VIEW = "view.apps.googleusercontent.com";
/** The Drive view's own client. */
export const viewClient = (...redirects: string[]) =>
	JSON.stringify({ web: { client_id: VIEW, client_secret: "s3cret", redirect_uris: redirects } });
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
	sub = "100000000000000000001";
	agentSub?: string;
	unticked: string[] = [];
	accepted = new Map<string, string>();
	/** What the Drive API moved to the trash. */
	trash: File[] = [];
	/** Uploads under way, by their address's ID. */
	#uploads = new Map<string, { about: Json; parts: Buffer[] }>();
	revoked = false;
	rotate = false;
	/** Test only: simulate a Google client-secret rotation and an import while a token response is in flight. */
	clientSecrets = new Map<string, string>();
	beforeTokenResponse?: () => Promise<void>;
	shared: Json[] = [];
	/** Every request, as `<server> <tool or method>`. */
	log: string[] = [];
	#real = globalThis.fetch;
	#codes = new Map<string, URLSearchParams>();
	#refresh = new Map<string, string>();
	#next = 1;

	start(): void {
		globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
			const url = new URL(input instanceof Request ? input.url : input);
			if (!url.hostname.endsWith("googleapis.com")) return this.#real(input, init);
			if (url.hostname === "oauth2.googleapis.com") {
				const response = this.#token(url.pathname, init?.body as URLSearchParams);
				const before = this.beforeTokenResponse;
				delete this.beforeTokenResponse;
				await before?.();
				return response;
			}
			if (url.href === "https://www.googleapis.com/oauth2/v3/certs") return Response.json({ keys: [jwk] });
			if (url.hostname === "www.googleapis.com") return this.#drive(url, init);
			return this.#mcp(url.hostname.replace("mcp.googleapis.com", ""), init);
		}) as typeof fetch;
	}
	stop(): void {
		globalThis.fetch = this.#real;
	}

	/** What the person's browser does on Google's page: agrees, and is sent back with a code. */
	agree(address: string): string {
		const asked = new URL(address);
		const code = `code-${this.#next++}`;
		this.#codes.set(code, asked.searchParams);
		const back = new URL(asked.searchParams.get("redirect_uri") ?? "");
		back.searchParams.set("state", asked.searchParams.get("state") ?? "");
		back.searchParams.set("code", code);
		return back.href;
	}

	#token(path: string, form: URLSearchParams): Response {
		this.log.push(path === "/revoke" ? "revoke" : String(form.get("grant_type")));
		if (path === "/revoke") return Response.json({});
		const client = String(form.get("client_id"));
		if (form.get("client_secret") !== (this.clientSecrets.get(client) ?? "s3cret"))
			return Response.json({ error: "invalid_client" }, { status: 401 });
		const invalid = () => Response.json({ error: "invalid_grant" }, { status: 400 });
		if (this.revoked) return invalid();
		const access = `access-${this.#next++}`;
		const token = { access_token: access, token_type: "Bearer", expires_in: 3600 };
		if (form.get("grant_type") === "refresh_token") {
			if (this.#refresh.get(String(form.get("refresh_token"))) !== client) return invalid();
			this.accepted.set(access, client);
			if (this.rotate) {
				const refresh = `refresh-${this.#next++}`;
				this.#refresh.delete(String(form.get("refresh_token")));
				this.#refresh.set(refresh, client);
				return Response.json({ ...token, refresh_token: refresh });
			}
			return Response.json(token);
		}
		const code = String(form.get("code"));
		const request = this.#codes.get(code);
		this.#codes.delete(code);
		const challenge = createHash("sha256")
			.update(String(form.get("code_verifier")))
			.digest("base64url");
		if (
			!request ||
			client !== request.get("client_id") ||
			request.get("redirect_uri") !== form.get("redirect_uri") ||
			request.get("code_challenge_method") !== "S256" ||
			request.get("code_challenge") !== challenge ||
			!request.get("nonce")
		)
			return invalid();
		this.accepted.set(access, client);
		const refresh = `refresh-${this.#next++}`;
		this.#refresh.set(refresh, client);
		const now = Math.floor(Date.now() / 1000);
		const claims = {
			iss: "https://accounts.google.com",
			aud: client,
			sub: client === VIEW ? this.sub : (this.agentSub ?? this.sub),
			nonce: request.get("nonce"),
			email: this.email,
			email_verified: true,
			iat: now,
			exp: now + 3600,
		};
		const payload = `${encode(header)}.${encode(claims)}`;
		const signature = sign("RSA-SHA256", Buffer.from(payload), privateKey).toString("base64url");
		const scopes = (request.get("scope") ?? "").split(" ").filter((one) => !this.unticked.includes(one));
		return Response.json({
			...token,
			refresh_token: refresh,
			id_token: `${payload}.${signature}`,
			scope: scopes.join(" "),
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
		if ((this.accepted.get(token) ?? VIEW) === VIEW) return new Response("", { status: 401 });
		try {
			return reply(this.#call(params));
		} catch (error) {
			if (!(error instanceof Refused)) throw error;
			return reply({ isError: true, content: [{ type: "text", text: error.message }] });
		}
	}

	/** The Drive API, as far as the view uses it. */
	async #drive(url: URL, init: RequestInit = {}): Promise<Response> {
		const { method = "GET" } = init;
		const { searchParams: query } = url;
		const path = url.pathname.replace(/^\/(upload\/)?drive\/v3\//, "");
		const no = (status: number, message: string) => Response.json({ error: { code: status, message } }, { status });
		this.log.push(`api ${method} ${path}`);
		const upload = this.#uploads.get(query.get("upload_id") ?? "");
		if (upload) {
			const range = /^bytes (?:(\d+)-(\d+)|\*)\/(\d+)$/.exec(new Headers(init.headers).get("content-range") ?? "");
			const part = Buffer.from(init.body as Uint8Array);
			const sent = upload.parts.reduce((sum, one) => sum + one.length, 0);
			if (!range || Number(range[1] ?? sent) !== sent) return no(400, "Wrong range.");
			upload.parts.push(part);
			if (sent + part.length < Number(range[3]))
				return part.length % (256 * 1024) === 0 ? new Response(null, { status: 308 }) : no(400, "Odd part.");
			const { about, parts } = upload;
			return Response.json(this.#shown(this.#make(about, Buffer.concat(parts).length)));
		}
		const token = new Headers(init.headers).get("authorization")?.replace("Bearer ", "") ?? "";
		if (this.accepted.get(token) !== VIEW) return no(401, "Invalid Credentials");
		const body = JSON.parse(String(init.body ?? "{}")) as Json;
		if (url.pathname.startsWith("/upload/")) {
			if (body.name === "refused.txt") return no(403, "The storage is full.");
			const id = `u${this.#next++}`;
			this.#uploads.set(id, { about: body, parts: [] });
			return new Response(null, { headers: { location: `${url.origin}${url.pathname}?upload_id=${id}` } });
		}
		if (path === "drives") return Response.json({ drives: [{ id: "drive00000001", name: "Team" }] });
		if (path === "files" && method === "POST") return Response.json(this.#shown(this.#make(body, 0)));
		if (path === "files") {
			const asked = /'(.*)' in parents/.exec(query.get("q") ?? "")?.[1];
			const found = this.files.filter(({ parentId }) => parentId === (asked === "root" ? ROOT : asked));
			// Two pages, as a long folder has.
			const next = query.get("pageToken") ? {} : { nextPageToken: "2" };
			const files = query.get("pageToken") ? found.slice(2) : found.slice(0, 2);
			return Response.json({ files: files.map((file) => this.#shown(file)), ...next });
		}
		const [, id, act] = path.split("/");
		const from = body.trashed === false ? this.trash : this.files;
		const file = from.find((one) => one.id === (id === "root" ? ROOT : id));
		if (id === ROOT) return Response.json({ id: ROOT, name: "My Drive", mimeType: FOLDER });
		if (!file) return no(404, `File not found: ${id}.`);
		if (act === "copy")
			return Response.json(
				this.#shown(
					this.#make({ name: `Copy of ${file.title}`, mimeType: file.mimeType, parents: [file.parentId] }, 0),
				),
			);
		if (method === "PATCH") {
			if (body.name) file.title = String(body.name);
			const to = query.get("addParents");
			if (to && query.get("removeParents") !== file.parentId) return no(403, "A file has one folder.");
			if (to) file.parentId = to === "root" ? ROOT : to;
			if (body.trashed !== undefined) {
				from.splice(from.indexOf(file), 1);
				(body.trashed ? this.trash : this.files).push(file);
			}
		}
		return Response.json(this.#shown(file));
	}
	#make({ mimeType, name, parents }: Json, size: number): File {
		const made = {
			id: `made000000${this.#next++}`,
			title: String(name),
			mimeType: String(mimeType),
			parentId: Array.isArray(parents) && parents[0] !== "root" ? String(parents[0]) : ROOT,
			owner: this.email,
			modifiedTime: new Date().toISOString(),
			fileSize: String(size),
		};
		this.files.push(made);
		return made;
	}
	/** A file as the Drive API words it. */
	#shown({ fileSize, id, mimeType, modifiedTime, owner, parentId, shortcutDetails, title }: File): Json {
		const { targetFileId, targetMimeType } = shortcutDetails ?? {};
		return {
			id,
			name: title,
			mimeType,
			parents: [parentId],
			...(owner ? { owners: [{ emailAddress: owner }] } : {}),
			...(modifiedTime ? { modifiedTime } : {}),
			...(fileSize ? { size: fileSize } : {}),
			...(shortcutDetails ? { shortcutDetails: { targetId: targetFileId, targetMimeType } } : {}),
		};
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
