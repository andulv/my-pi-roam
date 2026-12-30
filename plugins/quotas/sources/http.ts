// One request of a source (`fetchJson`): the provider's service asked with the headers a source names, once, within the
// read's deadline and a bound of its own, refusing redirects (a token goes to the address it was meant for and nowhere
// else), reading at most `ANSWER_MAX` bytes, and answering the body as JSON. A refusal of the service is a
// `ServiceRefusal` with its status alone: its body may echo the request, so no word of it reaches a person.
//
// Every source's `fetch` is a parameter, so a test answers what it likes without a network.

import type { Context, EpochMs } from "@earendil-works/pi-roam/v1";

/** How long one request may take, on top of the read's own deadline. */
const TIMEOUT_MS = 15_000;

/** The most one answer may weigh: a quota answer is a few kilobytes. */
const ANSWER_MAX = 1 << 20;

/** The service refused the request (a status outside 2xx). Its words are its status's alone. */
export class ServiceRefusal extends Error {
	readonly status: number;

	constructor(status: number) {
		super(`HTTP ${status}`);
		this.status = status;
	}
}

/** The request couldn't be made or its answer couldn't be read: the network's, a timeout's, or an answer that wasn't JSON. */
export class ServiceUnreachable extends Error {
	readonly cause: unknown;

	constructor(message: string, cause: unknown) {
		super(message);
		this.cause = cause;
	}
}

/**
 * `url` asked with `headers` (and `init` for a method or a body) as the read `context` allows: its abort ends the
 * request, as does `TIMEOUT_MS`; a redirect is refused; the answer is JSON. A thrown error is a `ServiceRefusal`, a
 * `ServiceUnreachable`, or the read's own abort.
 */
export async function fetchJson(
	fetch: typeof globalThis.fetch,
	url: string,
	headers: Record<string, string>,
	context: Context,
	init: { readonly method: "GET" | "POST"; readonly body?: string } = { method: "GET" },
): Promise<unknown> {
	const timeout = AbortSignal.timeout(TIMEOUT_MS);
	const read = context.abortSignal;
	const signal = read === undefined ? timeout : AbortSignal.any([read, timeout]);
	let response: Response;
	try {
		response = await fetch(url, { ...init, headers, redirect: "error", signal });
	} catch (error) {
		read?.throwIfAborted();
		if (timeout.aborted) throw new ServiceUnreachable("the provider took too long to answer", error);
		throw new ServiceUnreachable("the provider couldn't be reached", error);
	}
	if (!response.ok) {
		await response.body?.cancel();
		throw new ServiceRefusal(response.status);
	}
	const text = await response.text();
	if (text.length > ANSWER_MAX) throw new ServiceUnreachable("the provider's answer was too large", undefined);
	try {
		return JSON.parse(text);
	} catch (error) {
		throw new ServiceUnreachable("the provider's answer wasn't JSON", error);
	}
}

/** The words of a failed request for a person: a refusal's status beside the source's `refused`, the rest as told. */
export function failureWords(error: unknown, refused: (status: number) => string): string {
	if (error instanceof ServiceRefusal) return refused(error.status);
	if (error instanceof ServiceUnreachable) return error.message;
	return error instanceof Error ? error.message : String(error);
}

/** A record (any non-null object that isn't an array). */
export function record(value: unknown): Record<string, unknown> | undefined {
	return typeof value === "object" && value !== null && !Array.isArray(value)
		? (value as Record<string, unknown>)
		: undefined;
}

/** A finite number the service gave, as a number; a numeric string too (some services quote them); `undefined` for anything else. */
export function numberField(value: unknown, key: string): number | undefined {
	const raw = record(value)?.[key];
	if (raw === null || raw === undefined || raw === "") return undefined;
	const field = typeof raw === "number" ? raw : typeof raw === "string" ? Number(raw) : Number.NaN;
	return Number.isFinite(field) ? field : undefined;
}

/** A non-empty string the service gave; `undefined` for anything else. */
export function stringField(value: unknown, key: string): string | undefined {
	const raw = record(value)?.[key];
	return typeof raw === "string" && raw !== "" ? raw : undefined;
}

/**
 * A time the service gave as epoch ms: a number (seconds, before 10^10, or milliseconds), or an ISO string; `undefined`
 * for anything else, `null` included (a window the service says hasn't started keeps that as `null` at the caller).
 */
export function timeField(value: unknown): EpochMs | undefined {
	// The brand is minted here: a time a service gave, read as epoch ms.
	if (typeof value === "number" && Number.isFinite(value))
		return (value < 10_000_000_000 ? value * 1000 : value) as EpochMs;
	if (typeof value !== "string" || value === "") return undefined;
	const parsed = Date.parse(value);
	return Number.isNaN(parsed) ? undefined : (parsed as EpochMs);
}

/** `value` kept to 0 and 100. */
export function clampPercent(value: number): number {
	return Math.min(100, Math.max(0, value));
}
