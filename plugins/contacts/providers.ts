import { BookError, type Fields } from "./model.ts";
import {
	googleChanges,
	googleContact,
	googleSource,
	outlookChanges,
	outlookContact,
	type Row,
	row,
	rows,
	text,
} from "./provider-fields.ts";

export type Remote = { id: string; version: string; fields: Fields; readOnly?: boolean };

const people = "https://people.googleapis.com/v1/";
const graph = "https://graph.microsoft.com";
const contacts = `${graph}/v1.0/me/contacts`;

// Only saved contacts. Including READ_SOURCE_TYPE_PROFILE here risks copying someone else's
// profile data into a contact on update. Keep the same mask on list, get and write responses.
function googleUrl(path: string, query: Record<string, string> = {}) {
	const params = new URLSearchParams({
		sources: "READ_SOURCE_TYPE_CONTACT",
		personFields: "metadata,names,organizations,emailAddresses,phoneNumbers,addresses,urls,biographies",
		...query,
	});
	return `${people}${path}?${params}`;
}

function itemUrl(google: boolean, id: string) {
	if (google && /^people\/[\w-]+$/.test(id) && id !== "people/me") return people + id;
	if (!google && /^[\w+/=-]+$/.test(id)) return `${contacts}/${encodeURIComponent(id)}`;
	throw new BookError("Invalid contact ID. Sync contacts and try again.");
}

// Graph's continuation is an opaque, complete URL. It can resolve 'me' to 'users/{id}'.
function nextGraphPage(link: string) {
	const url = URL.parse(link);
	if (
		!url ||
		url.origin !== graph ||
		url.username ||
		url.password ||
		url.hash ||
		!/^\/v1\.0\/(me|users\/[\w.@-]+)\/contacts\/?$/i.test(url.pathname)
	) {
		throw new BookError("Outlook returned an invalid contacts page link.");
	}
	return url.href;
}

function stale() {
	return new BookError("The contact has changed or was deleted. Sync contacts before trying again.");
}

async function failure(name: string, response: Response) {
	const status = response.status;
	// Never expose a raw response, URL, access token or contact details in an error.
	const info = await response.text().catch(() => "");
	if (
		status === 404 ||
		status === 409 ||
		status === 412 ||
		(status === 400 && /failed_?precondition|ErrorIrresolvableConflict/i.test(info))
	)
		return stale();
	if (status === 401 || status === 403) return new BookError(`Check contact permissions and reconnect ${name}.`);
	if (status === 429) return new BookError(`${name} is limiting requests. Try again later.`);
	return new BookError(`${name} couldn't complete the contacts request (HTTP ${status}). Sync before retrying.`);
}

export function provider(which: "google" | "outlook", access: string, signal?: AbortSignal) {
	const google = which === "google";
	const name = google ? "Google" : "Outlook";
	const decode = google ? googleContact : outlookContact;

	async function request(url: string, method = "GET", body?: Row, etag?: string): Promise<Row> {
		const timeout = AbortSignal.timeout(60_000);
		try {
			const response = await fetch(url, {
				method,
				redirect: "error",
				signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
				headers: {
					Authorization: `Bearer ${access}`,
					...(body && { "Content-Type": "application/json" }),
					...(etag && { "If-Match": etag }),
				},
				body: body && JSON.stringify(body),
			});
			if (!response.ok) throw await failure(name, response);
			if (method === "DELETE") {
				await response.body?.cancel();
				return {};
			}
			const data = row(await response.json());
			if (data.error) throw new BookError(`${name} couldn't complete the contacts request. Sync before retrying.`);
			return data;
		} catch (error) {
			if (error instanceof BookError) throw error;
			if (signal?.aborted) throw new BookError("Contacts request canceled. Sync before retrying.");
			throw new BookError(`Couldn't get a response from ${name}. Sync contacts before retrying.`);
		}
	}

	async function list(): Promise<Remote[]> {
		const url = (pageToken?: string) =>
			googleUrl("people/me/connections", { pageSize: "500", ...(pageToken && { pageToken }) });
		let page = google ? url() : `${contacts}?$top=100`;
		const visited = new Set<string>();
		const result = new Map<string, Remote>();
		while (page) {
			if (visited.has(page) || visited.size >= 10_000)
				throw new BookError(`${name} didn't finish listing contacts.`);
			visited.add(page);
			const data = await request(page);
			// An empty Google protobuf list may be omitted. Graph always has 'value'.
			const entries = google ? data.connections : data.value;
			for (const entry of rows(google && entries === undefined ? [] : entries)) {
				const contact = decode(entry);
				result.set(contact.id, contact);
			}
			const next = text(google ? data.nextPageToken : data["@odata.nextLink"]);
			page = !next ? "" : google ? url(next) : nextGraphPage(next);
		}
		return [...result.values()];
	}

	async function current(before: Remote) {
		const url = itemUrl(google, before.id);
		const raw = await request(google ? googleUrl(before.id) : url);
		const fresh = decode(raw);
		if (fresh.id !== before.id || fresh.version !== before.version) throw stale();
		return { raw, url, etag: google ? undefined : text(raw["@odata.etag"]) };
	}

	async function save(before: Remote | null, next: Fields): Promise<Remote> {
		const existing = before && (await current(before));
		const changes = (google ? googleChanges : outlookChanges)(existing?.raw ?? {}, before?.fields, next);
		const mask = Object.keys(changes);
		if (!existing)
			return decode(await request(google ? googleUrl("people:createContact") : contacts, "POST", changes));
		if (!mask.length) return decode(existing.raw);
		if (!google) return decode(await request(existing.url, "PATCH", changes, existing.etag));
		// People requires the *source* etag, not just the HTTP resource etag. Only replace changed fields.
		const url = googleUrl(`${before.id}:updateContact`, { updatePersonFields: mask.join(",") });
		return decode(
			await request(url, "PATCH", {
				etag: existing.raw.etag,
				metadata: { sources: [googleSource(existing.raw)] },
				...changes,
			}),
		);
	}

	async function remove(before: Remote) {
		// People deleteContact has no version parameter. Preflight immediately before deleting.
		const { url, etag } = await current(before);
		await request(google ? `${url}:deleteContact` : url, "DELETE", undefined, etag);
	}

	return { list, save, remove };
}
