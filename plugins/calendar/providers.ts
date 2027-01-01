import { CalendarError, check, type Fields } from "./model.ts";
import { changes, event, type Row, row, rows, text } from "./provider-fields.ts";

export type Remote = {
	id: string;
	version: string;
	fields: Fields;
	readonlyReason: string;
	link: string;
	attendees: string[];
};

const primary = "https://www.googleapis.com/calendar/v3/calendars/primary/events";
const graph = "https://graph.microsoft.com";
const calendar = `${graph}/v1.0/me/calendar`;

// Preserve Graph's opaque query, including escapes. Graph can resolve 'me' to 'users/{id}'.
function nextGraphPage(link: string) {
	const url = URL.parse(link);
	if (
		!url ||
		url.origin !== graph ||
		url.username ||
		url.password ||
		url.hash ||
		!/^\/v1\.0\/(me|users\/[\w.@-]+)\/(calendar\/)?calendarView\/?$/i.test(url.pathname)
	)
		throw new CalendarError("Outlook returned an invalid calendar page link.");
	return url.href;
}

function stale() {
	return new CalendarError("The appointment changed or was deleted. Sync the calendar before trying again.");
}

function failure(name: string, status: number) {
	if ([404, 409, 410, 412].includes(status)) return stale();
	if (status === 401 || status === 403) return new CalendarError(`Check calendar permissions and reconnect ${name}.`);
	if (status === 429) return new CalendarError(`${name} is limiting requests. Try again later.`);
	return new CalendarError(`${name} couldn't complete the calendar request (HTTP ${status}). Sync before retrying.`);
}

function writable(before: Remote) {
	if (before.readonlyReason || before.attendees.length || before.fields.repeat !== "none")
		throw new CalendarError("This event is read-only. Make changes in the original calendar.");
}

export function provider(which: "google" | "outlook", access: string, signal?: AbortSignal) {
	const google = which === "google";
	const name = google ? "Google" : "Outlook";
	const events = google ? primary : `${calendar}/events`;
	const quiet = google ? "?sendUpdates=none" : "";

	async function request(url: string, method = "GET", body?: Row, version?: string): Promise<Row> {
		const timeout = AbortSignal.timeout(60_000);
		try {
			const response = await fetch(url, {
				method,
				redirect: "error",
				signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
				headers: {
					Authorization: `Bearer ${access}`,
					...(!google && { Prefer: 'outlook.timezone="UTC"' }),
					...(body && { "Content-Type": "application/json" }),
					...(version && { "If-Match": version }),
				},
				body: body && JSON.stringify(body),
			});
			if (!response.ok || method === "DELETE") {
				await response.body?.cancel();
				if (!response.ok) throw failure(name, response.status);
				return {};
			}
			const data = row(await response.json());
			if (data.error)
				throw new CalendarError(`${name} couldn't complete the calendar request. Sync before retrying.`);
			return data;
		} catch (error) {
			if (error instanceof CalendarError) throw error;
			if (signal?.aborted) throw new CalendarError("Calendar request canceled. Sync before retrying.");
			throw new CalendarError(`Couldn't get a response from ${name}. Sync the calendar before retrying.`);
		}
	}

	function canceled(raw: Row) {
		return google ? raw.status === "cancelled" : raw.isCancelled === true;
	}

	async function list(from: string, to: string): Promise<Remote[]> {
		const googlePage = (pageToken?: string) =>
			`${primary}?${new URLSearchParams({
				timeMin: from,
				timeMax: to,
				singleEvents: "true",
				showDeleted: "false",
				maxResults: "500",
				...(pageToken && { pageToken }),
			})}`;
		let page = google
			? googlePage()
			: `${calendar}/calendarView?${new URLSearchParams({ startDateTime: from, endDateTime: to, $top: "250" })}`;
		const visited = new Set<string>();
		const result = new Map<string, Remote>();
		while (page) {
			if (visited.has(page) || visited.size >= 1_000)
				throw new CalendarError(`${name} didn't finish listing appointments.`);
			visited.add(page);
			const data = await request(page);
			for (const raw of rows(google ? data.items : data.value)) {
				if (canceled(raw)) continue;
				const item = event(google, raw);
				result.set(item.id, item);
			}
			const next = text(google ? data.nextPageToken : data["@odata.nextLink"]);
			page = !next ? "" : google ? googlePage(next) : nextGraphPage(next);
		}
		return [...result.values()];
	}

	// Graph sends cancellation mail even on DELETE of a meeting. Require a fresh full
	// single appointment (not a projection), then condition the write on that same ETag.
	async function current(before: Remote) {
		writable(before);
		if (!(google ? /^[\w-]+$/ : /^[\w+/=-]+$/).test(before.id)) throw stale();
		const url = `${events}/${encodeURIComponent(before.id)}`;
		const raw = await request(url);
		if (canceled(raw)) throw stale();
		const fresh = event(google, raw);
		if (fresh.id !== before.id || fresh.version !== before.version) throw stale();
		writable(fresh);
		return { raw, fresh, url: url + quiet };
	}

	async function save(before: Remote | null, next: Fields): Promise<Remote> {
		if (next.repeat !== "none") throw new CalendarError("Create or edit recurring events in the original calendar.");
		check(next);
		const existing = before && (await current(before));
		const body = changes(google, existing?.raw ?? {}, existing?.fresh.fields, next);
		if (existing && !Object.keys(body).length) return existing.fresh;
		const raw = existing
			? await request(existing.url, "PATCH", body, existing.fresh.version)
			: await request(events + quiet, "POST", body);
		if (canceled(raw) || (existing && raw.id !== existing.fresh.id)) throw stale();
		return event(google, raw);
	}

	async function remove(before: Remote) {
		const { url, fresh } = await current(before);
		await request(url, "DELETE", undefined, fresh.version);
	}

	return { list, save, remove };
}
