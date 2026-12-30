// OpenRouter quotas: the account's prepaid credit and what the key spent, as OpenRouter's endpoints tell them with the
// API key Pi's `openrouter` provider holds.
//
//   GET https://openrouter.ai/api/v1/credits
//     data.total_credits, data.total_usage   -> credits: what's left of everything purchased (USD)
//   GET https://openrouter.ai/api/v1/key
//     data.usage_daily | usage_weekly | usage_monthly, data.limit, data.limit_remaining
//                                            -> the key's spend and its own limit, when it has one
//
// OpenRouter documents a management key for the credit read; the inference key Pi holds is accepted. The credit read
// decides success; a failed key read only leaves the spend out. Amounts are USD.

import type { QuotaRead, QuotaReadContext, QuotaSource } from "../contract.server.ts";
import type { QuotaCredits } from "../contract.ts";
import { failureWords, fetchJson, numberField, record } from "./http.ts";

const CREDITS_URL = "https://openrouter.ai/api/v1/credits";
const KEY_URL = "https://openrouter.ai/api/v1/key";

/** The source: every `openrouter` account. */
export function openRouterSource(fetch: typeof globalThis.fetch = globalThis.fetch): QuotaSource {
	return {
		id: "openrouter",
		matches: (account) => account.providerType === "openrouter",
		read: (read) => readOpenRouter(read, fetch),
	};
}

/** Reads an OpenRouter account's credit and the key's spend. */
export async function readOpenRouter(read: QuotaReadContext, fetch: typeof globalThis.fetch): Promise<QuotaRead> {
	const { auth } = await read.authorize();
	const key = auth.apiKey;
	if (key === undefined || key === "") throw new Error("OpenRouter: the account gave no key to read its credit");
	const headers = { Authorization: `Bearer ${key}`, Accept: "application/json" };
	try {
		const credits = await fetchJson(fetch, CREDITS_URL, headers, read.context);
		const keyData = await fetchJson(fetch, KEY_URL, headers, read.context).catch(() => undefined);
		const credit = openRouterCredits(credits, keyData);
		if (credit === null) throw new Error("OpenRouter: the credit answer told no balance");
		return {
			kind: "reading",
			windows: [],
			credits: credit,
			resets: null,
			spend: null,
			plan: null,
			peakPricing: null,
		};
	} catch (error) {
		throw new Error(`OpenRouter: ${failureWords(error, (status) => `OpenRouter answered ${status} for the credit`)}`);
	}
}

/** The credit of a credits answer, with the key's spend and limit when the key answer gives them; `null` without both totals. */
export function openRouterCredits(credits: unknown, key: unknown): QuotaCredits | null {
	const totals = record(record(credits)?.data);
	const totalCredits = numberField(totals, "total_credits");
	const totalUsage = numberField(totals, "total_usage");
	if (totalCredits === undefined || totalUsage === undefined) return null;
	const data = record(record(key)?.data);
	const spent = (field: string) => nonNegative(numberField(data, field));
	const limit = nonNegative(numberField(data, "limit"));
	const remaining = nonNegative(numberField(data, "limit_remaining"));
	return {
		remaining: Math.max(0, totalCredits - totalUsage),
		total: Math.max(0, totalCredits),
		currency: "USD",
		...spentOrNone("spentToday", spent("usage_daily")),
		...spentOrNone("spentThisWeek", spent("usage_weekly")),
		...spentOrNone("spentThisMonth", spent("usage_monthly")),
		...(limit === undefined ? {} : { keyLimit: { limit, remaining: remaining ?? 0 } }),
	};
}

/** `value` kept at zero or more. */
function nonNegative(value: number | undefined): number | undefined {
	return value === undefined ? undefined : Math.max(0, value);
}

/** One spend field of the credits, when the key answer gave it. */
function spentOrNone(
	name: "spentToday" | "spentThisWeek" | "spentThisMonth",
	value: number | undefined,
): Partial<QuotaCredits> {
	return value === undefined ? {} : { [name]: value };
}
