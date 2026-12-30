// OpenAI Codex (ChatGPT subscription) quotas: the five-hour and weekly windows, the plan and the banked resets, as
// ChatGPT's usage endpoints tell them with the subscription's OAuth access token Pi's `openai-codex` provider holds.
//
//   GET https://chatgpt.com/backend-api/wham/usage
//     plan_type                                   -> the plan ("plus", "pro")
//     rate_limit.primary_window | five_hour       -> five_hours
//     rate_limit.secondary_window | weekly         -> week
//       used_percent | percent_left               -> used (0 to 1)
//       reset_at | reset_time_ms                  -> resetsAt (epoch s or ms; null: the window hasn't started)
//   GET https://chatgpt.com/backend-api/wham/rate-limit-reset-credits
//     available_count, credits[].expires_at        -> resets (displayed, never redeemed here)
//
// The account id the endpoints name (`ChatGPT-Account-Id`) is the access token's own claim (`chatgpt_account_id`, under
// `https://api.openai.com/auth`), as pi-ai reads it at sign-in; no credential beyond the token is read. An account
// signed in with an API key has no such windows: nothing is asked for it.

import type { EpochMs } from "@earendil-works/pi-roam/v1";
import type { QuotaRead, QuotaReadContext, QuotaSource } from "../contract.server.ts";
import type { QuotaResetGrant, QuotaResets, QuotaWindow } from "../contract.ts";
import { clampPercent, failureWords, fetchJson, numberField, record, stringField, timeField } from "./http.ts";

const USAGE_URL = "https://chatgpt.com/backend-api/wham/usage";
const RESETS_URL = "https://chatgpt.com/backend-api/wham/rate-limit-reset-credits";
const ACCOUNT_CLAIM = "https://api.openai.com/auth";

/** The Codex source: every `openai-codex` account; a subscription's windows are read, an API key's are none. */
export function openAiCodexSource(fetch: typeof globalThis.fetch = globalThis.fetch): QuotaSource {
	return {
		id: "openai-codex",
		matches: (account) => account.providerType === "openai-codex",
		read: (read) => readCodex(read, fetch),
	};
}

/** Reads a Codex subscription's windows, plan and banked resets. */
export async function readCodex(read: QuotaReadContext, fetch: typeof globalThis.fetch): Promise<QuotaRead> {
	if (read.account.method === "api_key") {
		return { kind: "unavailable", why: { why: "api_key" } };
	}
	const { auth } = await read.authorize();
	const token = auth.apiKey;
	if (token === undefined || token === "") throw new Error("Codex: the account gave no sign-in to read its usage");
	const accountId = accountIdOf(token);
	const headers = {
		Authorization: `Bearer ${token}`,
		Accept: "application/json",
		...(accountId === undefined ? {} : { "ChatGPT-Account-Id": accountId }),
		Origin: "https://chatgpt.com",
		Referer: "https://chatgpt.com/",
	};
	const refused = (status: number) =>
		status === 401
			? "ChatGPT refused the sign-in: sign in to the OpenAI Codex provider again"
			: status === 403
				? "ChatGPT refused to tell this account's usage"
				: status === 429
					? "ChatGPT asked to wait before reading the usage again"
					: `ChatGPT answered ${status} for the usage`;
	try {
		const usage = await fetchJson(fetch, USAGE_URL, headers, read.context);
		const plan = stringField(usage, "plan_type");
		// The credits endpoint is the authoritative reset source; a failure there only leaves the resets out.
		const credits = await fetchJson(fetch, RESETS_URL, headers, read.context).catch(() => undefined);
		return {
			kind: "reading",
			windows: codexWindows(usage),
			credits: null,
			resets: codexResets(credits),
			spend: null,
			plan: plan === undefined ? null : { id: plan.slice(0, 60) },
			peakPricing: null,
		};
	} catch (error) {
		throw new Error(`Codex: ${failureWords(error, refused)}`);
	}
}

/** The account id a ChatGPT access token carries, from its payload's claim; `undefined` when it carries none. */
export function accountIdOf(accessToken: string): string | undefined {
	try {
		const payload = accessToken.split(".")[1];
		if (payload === undefined) return undefined;
		const claims = record(JSON.parse(atob(payload.replace(/-/g, "+").replace(/_/g, "/"))));
		return stringField(claims?.[ACCOUNT_CLAIM], "chatgpt_account_id");
	} catch {
		return undefined;
	}
}

/** The windows of a usage answer `body`: the primary (five-hour) and the secondary (weekly), each once. */
export function codexWindows(body: unknown): QuotaWindow[] {
	const root = record(body);
	const limit = record(root?.rate_limit) ?? record(root?.rate_limits);
	if (limit === undefined) return [];
	const candidates: readonly [unknown, QuotaWindow["period"], "5-hour limit" | "Weekly limit"][] = [
		[limit.primary_window ?? limit.primary ?? limit.five_hour_limit ?? limit.five_hour, "five_hours", "5-hour limit"],
		[limit.secondary_window ?? limit.secondary ?? limit.weekly_limit ?? limit.weekly, "week", "Weekly limit"],
	];
	return candidates.flatMap(([value, byPosition, label]): QuotaWindow[] => {
		const window = record(value);
		if (window === undefined) return [];
		const used = usedShare(window);
		if (used === undefined) return [];
		// A window longer than six days is the weekly one wherever the service lists it.
		const seconds = numberField(window, "limit_window_seconds");
		const period = seconds !== undefined && seconds >= 6 * 24 * 60 * 60 ? "week" : byPosition;
		const resetsAt = timeField(window.reset_at) ?? timeField(window.reset_time_ms);
		const notStarted = window.reset_at === null || window.reset_time_ms === null;
		return [
			{
				label: period === "week" ? "Weekly limit" : label,
				period,
				used,
				resetsAt: resetsAt ?? null,
				...(notStarted ? { started: false } : {}),
			},
		];
	});
}

/** A window's used share as 0 to 1, from its `used_percent` or its remaining percent; `undefined` when it tells neither. */
function usedShare(window: Record<string, unknown>): number | undefined {
	const used =
		numberField(window, "used_percent") ??
		complement(numberField(window, "percent_left") ?? numberField(window, "remaining_percent"));
	return used === undefined ? undefined : clampPercent(used) / 100;
}

/** `percent`'s complement to 100. */
function complement(percent: number | undefined): number | undefined {
	return percent === undefined ? undefined : 100 - percent;
}

/** The banked resets of a rate-limit-reset-credits answer: the count the service states, and each available credit's expiry. */
export function codexResets(body: unknown): QuotaResets | null {
	const root = record(body);
	if (root === undefined) return null;
	const credits = Array.isArray(root.credits) ? root.credits : [];
	const grants: QuotaResetGrant[] = credits.flatMap((entry): QuotaResetGrant[] => {
		const credit = record(entry);
		const id = stringField(credit, "id");
		if (credit?.status !== "available" || id === undefined) return [];
		const expiresAt = timeField(credit.expires_at);
		return [{ label: "Limit reset", ...(expiresAt === undefined ? {} : { expiresAt }) }];
	});
	const stated = numberField(root, "available_count");
	const count = stated === undefined ? grants.length : Math.round(stated);
	if (count <= 0 && grants.length === 0) return null;
	const expiries = grants.flatMap((grant) => (grant.expiresAt === undefined ? [] : [grant.expiresAt]));
	return {
		availableCount: Math.max(0, count),
		...(expiries.length === 0 ? {} : { nearestExpiry: Math.min(...expiries) as EpochMs }),
		grants,
	};
}
