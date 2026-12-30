// Z.AI (GLM Coding Plan) quotas: the five-hour and weekly windows and the monthly web searches, and the plan, as Z.AI's
// Coding Plan usage endpoint tells them with the API key Pi's `zai` (or `zai-coding-cn`) provider holds.
//
//   GET <origin>/api/monitor/usage/quota/limit
//     code | success | error | msg            -> a business failure comes with HTTP 200; read here, not as empty data
//     data.level                                 -> the plan ("pro")
//     data.limits[]  TOKENS_LIMIT unit 3         -> five_hours, percentage
//                    TOKENS_LIMIT unit 6         -> week, percentage
//                    TIME_LIMIT                   -> month, count (currentValue of usage)
//                    percentage | currentValue, usage, nextResetTime (ISO; null: not started)
//
// The origin is the provider's own address (z.ai, or open.bigmodel.cn for `zai-coding-cn`), the key going as a bearer on
// z.ai and as the raw `Authorization` on bigmodel.cn, as each station asks. Web searches that omit a reset time roll over
// at the next UTC month start. The Coding Plan prices its windows at ×3 on weekdays 14:00–18:00 UTC+8 (peakPricing, a
// fact of the plan rather than of the account). Reset cards live in ZCode's own account service behind its own sign-in,
// which Pi doesn't hold: they aren't read here.

import type { EpochMs } from "@earendil-works/pi-roam/v1";
import type { QuotaRead, QuotaReadContext, QuotaSource } from "../contract.server.ts";
import type { QuotaWindow } from "../contract.ts";
import { clampPercent, failureWords, fetchJson, numberField, record, stringField, timeField } from "./http.ts";

/** The Z.AI source: every `zai` and `zai-coding-cn` account; a plan's windows are read. */
export function zaiSource(fetch: typeof globalThis.fetch = globalThis.fetch): QuotaSource {
	return {
		id: "zai",
		matches: (account) => account.providerType === "zai" || account.providerType === "zai-coding-cn",
		read: (read) => readZai(read, fetch),
	};
}

/** The Coding Plan's peak pricing: weekdays by Singapore's clock (UTC+8), 14:00–18:00 there (06:00–10:00 UTC), at three times the quota. */
const PEAK = { utcStartHour: 6, hours: 4, weekdaysOnly: true, tzOffsetMinutes: 8 * 60, factor: 3 } as const;

/** Reads a Coding Plan's windows and plan. */
export async function readZai(read: QuotaReadContext, fetch: typeof globalThis.fetch): Promise<QuotaRead> {
	const { auth } = await read.authorize();
	const key = auth.apiKey;
	if (key === undefined || key === "") throw new Error("Z.AI: the account gave no key to read its usage");
	const baseUrl = auth.baseUrl ?? (await read.defaultBaseUrl());
	if (baseUrl === undefined) throw new Error("Z.AI: the provider's address isn't known");
	const origin = new URL(baseUrl).origin;
	// The China station (open.bigmodel.cn) authenticates with the raw key; z.ai with a bearer.
	const authorization = origin.includes("bigmodel.cn") ? key : `Bearer ${key}`;
	try {
		const body = await fetchJson(
			fetch,
			`${origin}/api/monitor/usage/quota/limit`,
			{ Authorization: authorization, Accept: "application/json" },
			read.context,
		);
		const business = businessFailure(body);
		if (business !== undefined) throw new Error(`Z.AI: ${business}`);
		const level = stringField(record(body)?.data, "level");
		return {
			kind: "reading",
			windows: zaiWindows(body),
			credits: null,
			resets: null,
			spend: null,
			plan: level === undefined ? null : { id: level.slice(0, 60) },
			peakPricing: { ...PEAK },
		};
	} catch (error) {
		throw new Error(`Z.AI: ${failureWords(error, (status) => `Z.AI answered ${status} for the usage`)}`);
	}
}

/** The windows of a usage answer: the five-hour and weekly tokens limits and the monthly web searches, in that order. */
export function zaiWindows(body: unknown): QuotaWindow[] {
	const limits = limitsOf(body);
	if (limits.length === 0) return [];
	const windows: QuotaWindow[] = [];
	const session = findLimit(limits, "TOKENS_LIMIT", 3);
	const sessionPercent = numberField(session, "percentage");
	if (session !== undefined && sessionPercent !== undefined) {
		windows.push(percentWindow("5-hour limit", "five_hours", clampPercent(sessionPercent), session));
	}
	const weekly = findLimit(limits, "TOKENS_LIMIT", 6);
	const weeklyPercent = numberField(weekly, "percentage");
	if (weekly !== undefined && weeklyPercent !== undefined) {
		windows.push(percentWindow("Weekly limit", "week", clampPercent(weeklyPercent), weekly));
	}
	const searches = findLimit(limits, "TIME_LIMIT");
	const used = numberField(searches, "currentValue");
	const limit = numberField(searches, "usage");
	if (searches !== undefined && used !== undefined && limit !== undefined && limit > 0) {
		const resetsAt = timeField(searches.nextResetTime) ?? nextUtcMonthStart();
		windows.push({ label: "Monthly web searches", period: "month", count: { used, limit }, resetsAt });
	}
	return windows;
}

/** A percentage window of a limit `limit`: its reset time, and `started: false` when the service says it hasn't begun. */
function percentWindow(
	label: string,
	period: QuotaWindow["period"],
	percent: number,
	limit: Record<string, unknown>,
): QuotaWindow {
	return {
		label,
		period,
		used: percent / 100,
		resetsAt: timeField(limit.nextResetTime) ?? null,
		...(limit.nextResetTime === null ? { started: false } : {}),
	};
}

/** The limits of a usage answer: `{ data: { limits: [] } }`, or a top-level `limits` or array. */
function limitsOf(body: unknown): Record<string, unknown>[] {
	const root = record(body);
	const container = root?.data ?? root;
	const list = Array.isArray(container) ? container : record(container)?.limits;
	if (!Array.isArray(list)) return [];
	return list.flatMap((entry): Record<string, unknown>[] => {
		const limit = record(entry);
		return limit === undefined ? [] : [limit];
	});
}

/**
 * The limit of `type` (by `type` or `name`) and `unit`: the entry with that unit, else the first of the type with no
 * unit at all (the Coding Plan lists its five-hour and weekly limits under one type, by unit).
 */
function findLimit(
	limits: readonly Record<string, unknown>[],
	type: string,
	unit?: number,
): Record<string, unknown> | undefined {
	let fallback: Record<string, unknown> | undefined;
	for (const limit of limits) {
		if (limit.type !== type && limit.name !== type) continue;
		if (unit === undefined) return limit;
		if (limit.unit === unit) return limit;
		if (fallback === undefined && limit.unit === undefined) fallback = limit;
	}
	return fallback;
}

/**
 * A business failure the service states in a 200 answer (`code` other than 200, `success: false`, or an `error`): Z.AI
 * tells an refused key, a rate limit or a permission failure this way, so it is surfaced, never read as empty data.
 */
export function businessFailure(body: unknown): string | undefined {
	const root = record(body);
	if (root === undefined) return undefined;
	const failed =
		(root.code !== undefined && String(root.code) !== "200") || root.success === false || root.error != null;
	if (!failed) return undefined;
	const detail =
		stringField(record(root.error), "message") ??
		stringField(root, "msg") ??
		stringField(root, "message") ??
		(typeof root.error === "string" && root.error !== "" ? root.error : undefined);
	const code = root.code === undefined ? undefined : `code ${String(root.code)}`;
	const said = detail ?? code;
	return said === undefined
		? "Z.AI rejected the usage request"
		: `Z.AI rejected the usage request: ${said.slice(0, 180)}`;
}

/** The next first of a UTC month, in ms. */
function nextUtcMonthStart(now: Date = new Date()): EpochMs {
	return Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1) as EpochMs;
}
