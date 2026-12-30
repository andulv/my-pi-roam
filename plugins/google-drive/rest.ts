// Google's Drive API, for what a person does in the Drive view. Agents never come this way: Google wants them on its
// MCP servers (`mcp.ts`), with a client of their own.
import { isRecord, type Json, text } from "./json.ts";
import { GoogleProblem } from "./oauth.ts";

/** Google didn't take the token. Nothing was done. */
export class Unauthorized extends Error {}
export class DriveProblem extends GoogleProblem {}

const API = "https://www.googleapis.com/drive/v3/";
const UPLOAD = "https://www.googleapis.com/upload/drive/v3/files";
/** Google takes parts of any multiple of 256 KiB. */
const PART = 8 * 1024 * 1024;

type Ask = {
	readonly method?: "GET" | "POST" | "PATCH";
	readonly query?: Readonly<Record<string, string | undefined>>;
	readonly body?: Json;
};
/** One call of the API, with a token Google takes. */
export type Drive = (path: string, ask?: Ask) => Promise<Json>;

const addressOf = (base: string, query: Ask["query"] = {}): URL => {
	const url = new URL(base);
	// Files in shared drives too, wherever that has a meaning.
	url.searchParams.set("supportsAllDrives", "true");
	for (const [key, value] of Object.entries(query)) if (value) url.searchParams.set(key, value);
	return url;
};

async function send(url: URL | string, init: RequestInit, signal?: AbortSignal): Promise<Response> {
	const limit = AbortSignal.timeout(300_000);
	try {
		return await fetch(url, {
			...init,
			// The token goes to this address and nowhere else.
			redirect: "manual",
			signal: signal ? AbortSignal.any([signal, limit]) : limit,
		});
	} catch (error) {
		signal?.throwIfAborted();
		throw new DriveProblem(`Google Drive can't be reached (${(error as Error).message}).`);
	}
}

/** What Google answered, or why it didn't do it, in its own words. */
async function answerOf(response: Response): Promise<Json> {
	const body: unknown = await response.json().catch(() => undefined);
	const answer = isRecord(body) ? body : {};
	if (response.ok) return answer;
	if (response.status === 401) throw new Unauthorized();
	const why = isRecord(answer.error) ? text(answer.error.message) : "";
	throw new DriveProblem(why || `Google Drive answered with status ${response.status}.`);
}

export const driveWith =
	(token: string, signal?: AbortSignal): Drive =>
	async (path, { body, method = "GET", query } = {}) =>
		answerOf(
			await send(
				addressOf(API + path, query),
				{
					method,
					headers: {
						Authorization: `Bearer ${token}`,
						...(body ? { "Content-Type": "application/json" } : {}),
					},
					...(body ? { body: JSON.stringify(body) } : {}),
				},
				signal,
			),
		);

/** Begins an upload. Google answers an address for its bytes, which needs no token any more. */
export async function beginUpload(
	token: string,
	{ about, fields, mimeType, size }: { about: Json; fields: string; mimeType: string; size: number },
	signal?: AbortSignal,
): Promise<string> {
	const response = await send(
		addressOf(UPLOAD, { uploadType: "resumable", fields }),
		{
			method: "POST",
			headers: {
				Authorization: `Bearer ${token}`,
				"Content-Type": "application/json",
				"X-Upload-Content-Type": mimeType,
				"X-Upload-Content-Length": String(size),
			},
			body: JSON.stringify(about),
		},
		signal,
	);
	const to = response.headers.get("location");
	if (response.ok && to && new URL(to).hostname.endsWith(".googleapis.com")) return to;
	await answerOf(response);
	throw new DriveProblem("Google Drive didn't take the file.");
}

/** Sends the bytes part by part, so that a large file never lies in memory as a whole. */
export async function sendBytes(
	to: string,
	size: number,
	bytes: AsyncIterable<Uint8Array>,
	signal?: AbortSignal,
): Promise<Json> {
	let sent = 0;
	const put = async (part: Buffer): Promise<Response> => {
		const range = part.length > 0 ? `bytes ${sent}-${sent + part.length - 1}/${size}` : `bytes */${size}`;
		sent += part.length;
		return send(to, { method: "PUT", headers: { "Content-Range": range }, body: Uint8Array.from(part) }, signal);
	};
	let held: Uint8Array[] = [];
	let length = 0;
	for await (const chunk of bytes) {
		held.push(chunk);
		length += chunk.length;
		// The last part waits for the end: Google finishes the file with it.
		while (length > PART) {
			const all = Buffer.concat(held);
			const response = await put(all.subarray(0, PART));
			// 308: go on.
			if (response.status !== 308) return answerOf(response);
			held = [all.subarray(PART)];
			length -= PART;
		}
	}
	if (sent + length !== size) throw new DriveProblem("The file didn't arrive as a whole. Try again.");
	return answerOf(await put(Buffer.concat(held)));
}
