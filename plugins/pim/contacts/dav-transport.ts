import { davAgent, publicEndpoint } from "./dav-network.ts";
import { BookError, Conflict } from "./model.ts";

export function incomplete(): never {
	throw new BookError("Incomplete CardDAV response. The cached address book was not replaced. Sync again.");
}
export function href(value: unknown, base: string): string {
	if (typeof value !== "string" || !value || value.length > 4096 || /[\\?#\s]/.test(value)) incomplete();
	const url = URL.parse(value, base);
	if (!url || !publicEndpoint(url))
		throw new BookError("The CardDAV server returned an unexpected address. Credentials were not forwarded.");
	// Resolve equivalent percent escapes consistently without turning a segment into a path.
	try {
		for (const segment of value.split("/")) {
			const decoded = decodeURIComponent(segment);
			if (decoded === "." || decoded === ".." || /[/\\%]/.test(decoded) || /\p{Cc}/u.test(decoded)) incomplete();
		}
		return (
			url.origin +
			url.pathname
				.split("/")
				.map((part) => encodeURIComponent(decodeURIComponent(part)))
				.join("/")
		);
	} catch {
		return incomplete();
	}
}
export function folder(value: unknown, base: string) {
	const url = href(value, base);
	return url.endsWith("/") ? url : `${url}/`;
}
export function child(value: unknown, parent: string) {
	const url = href(value, parent);
	if (!url.startsWith(parent) || !url.slice(parent.length) || url.slice(parent.length).includes("/")) incomplete();
	return url;
}
export function stale(): never {
	throw new Conflict(
		"This contact changed or was deleted on the CardDAV server. Sync before retrying. Your edits have not been merged.",
	);
}
export function failure(status: number): never {
	if ([404, 409, 412].includes(status)) stale();
	if (status === 401)
		throw new BookError("The server rejected the sign-in. Check your username and password or use an app password.");
	if (status === 403) throw new BookError("The CardDAV server denied access. Check the address book permissions.");
	if (status === 429) throw new BookError("The CardDAV server is limiting requests. Try again later.");
	throw new BookError(`The CardDAV server could not complete the request (HTTP ${status}). Sync before retrying.`);
}

export function transport(user: string, password: Uint8Array, server: string, signal?: AbortSignal) {
	if (
		!user ||
		user !== user.trim() ||
		/[:\r\n\0]/.test(user) ||
		!password.length ||
		password.some((c) => c === 0 || c === 10 || c === 13)
	)
		throw new BookError("Enter your CardDAV username and password.");
	const deadline = AbortSignal.timeout(120_000);
	let remaining = 96 * 1024 * 1024;
	const request =
		(discovery: boolean): typeof fetch =>
		async (input, init) => {
			let url = href(input instanceof Request ? input.url : input.toString(), server);
			const headers = new Headers(init?.headers);
			const value = Buffer.concat([Buffer.from(`${user}:`), password]);
			try {
				headers.set("Authorization", `Basic ${value.toString("base64")}`);
			} finally {
				value.fill(0);
			}
			const timeout = AbortSignal.timeout(30_000);
			try {
				const options = {
					...init,
					headers,
					dispatcher: davAgent,
					redirect: discovery ? ("manual" as const) : ("error" as const),
					signal: AbortSignal.any(signal ? [signal, deadline, timeout] : [deadline, timeout]),
				};
				let response = await fetch(url, options);
				// An explicit discovery path is authoritative. For a bare host whose
				// root is a web page, also try its RFC 6764 path. Never retry a login failure.
				if (
					discovery &&
					init?.method === "PROPFIND" &&
					url === server &&
					new URL(url).pathname === "/" &&
					[200, 404, 405, 501].includes(response.status)
				) {
					await response.body?.cancel();
					url = href("/.well-known/carddav", url);
					response = await fetch(url, options);
				}
				// Only replay read-only discovery requests. Validate each hop *before* sending auth.
				for (let hops = 0; discovery && [301, 302, 307, 308].includes(response.status); hops++) {
					await response.body?.cancel();
					if (hops >= 3 || init?.method !== "PROPFIND") incomplete();
					url = href(response.headers.get("location"), url);
					response = await fetch(url, options);
				}
				if (discovery) location = url;
				const { status } = response;
				const xml = init?.method === "REPORT" || init?.method === "PROPFIND";
				if (discovery && [200, 404, 405, 501].includes(status)) {
					await response.body?.cancel();
					throw new BookError("CardDAV discovery is unavailable here. Check your provider’s HTTPS discovery URL.");
				}
				if (!response.ok && !(status === 403 && init?.method === "REPORT")) {
					await response.body?.cancel();
					failure(status);
				}
				if (!xml && init?.method !== "GET") {
					await response.body?.cancel();
					return new Response(null, { status });
				}
				if (xml && status !== 207 && status !== 403) {
					await response.body?.cancel();
					incomplete();
				}
				const reader = response.body?.getReader();
				if (!reader) incomplete();
				const limit = (xml ? 16 : 4) * 1024 * 1024;
				const chunks: Uint8Array[] = [];
				let size = 0;
				for (;;) {
					const part = await reader.read();
					if (part.done) break;
					size += part.value.length;
					remaining -= part.value.length;
					if (size > limit || remaining < 0) {
						await reader.cancel();
						throw new BookError(
							"This CardDAV response exceeds the download limit. The cache has not been replaced.",
						);
					}
					chunks.push(part.value);
				}
				const body = new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks));
				if (xml && /<!DOCTYPE|<!ENTITY/i.test(body)) incomplete();
				return new Response(body, { status, headers: response.headers });
			} catch (e) {
				if (e instanceof BookError) throw e;
				throw new BookError(
					"Could not reach the CardDAV server securely. Check its public HTTPS address. Sync before retrying any changes.",
				);
			}
		};
	let location = server;
	return { fetch: request(false), discovery: request(true), location: () => location };
}
