// Anthropic (Claude subscription) quotas: the five-hour limit, the weekly limit and each model family's weekly one, the
// plan, the banked limit resets and the usage credits, as Anthropic's OAuth usage service tells them with the
// subscription's OAuth access token Pi's `anthropic` provider holds.
//
//   GET https://api.anthropic.com/api/oauth/usage?cedar_ember=1
//     limits[].kind  session | weekly_all | weekly_scoped -> five_hours | week | week (a family's)
//     limits[].percent                                   -> used (0 to 1)
//     limits[].resets_at                                 -> resetsAt (ISO; null: the limit hasn't started)
//     limits[].scope.model.display_name                  -> model, the family's name
//     weekly_scoped_shares[].allowance_percent_of_weekly -> allowanceOfWeekly, by limit_index
//     cedar_ember.grants[]                               -> resets (displayed; redeemed on claude.ai)
//     spend                                              -> spend (the usage credits after the plan)
//   GET https://api.anthropic.com/api/oauth/profile
//     organization.organization_type, subscription_status -> the plan
//
// Without the `cedar_ember` flag, or with a plain client's User-Agent, the service leaves out the reset grants and the
// scoped limits (`ineligible_reason: cli_version`), so the request states the lowest Claude Code version observed to get
// them, as the Claude Code CLI's own `/usage` does. An account signed in with an API key has no such limits: nothing is
// asked for it. The endpoint isn't documented: the parse takes what it knows and skips the rest.

import type { EpochMs } from "@earendil-works/pi-roam/v1";
import type { QuotaRead, QuotaReadContext, QuotaSource } from "../contract.server.ts";
import type { QuotaPlan, QuotaResetGrant, QuotaResets, QuotaSpend, QuotaWindow } from "../contract.ts";
import { clampPercent, failureWords, fetchJson, numberField, record, stringField, timeField } from "./http.ts";

const USAGE_URL = "https://api.anthropic.com/api/oauth/usage?cedar_ember=1";
const PROFILE_URL = "https://api.anthropic.com/api/oauth/profile";
/** The beta Anthropic's OAuth endpoints ask for. */
const OAUTH_BETA = "oauth-2025-04-20";
/** The User-Agent that gets the reset grants and the scoped limits told (see the file's head). */
const USER_AGENT = "claude-cli/2.2.0 (external, cli)";

/** The Anthropic source: every `anthropic` account; a subscription's limits are read, an API key's are none. */
export function anthropicSource(fetch: typeof globalThis.fetch = globalThis.fetch): QuotaSource {
	return {
		id: "anthropic",
		matches: (account) => account.providerType === "anthropic",
		read: (read) => readAnthropic(read, fetch),
	};
}

/** Reads a Claude subscription's limits, plan, banked resets and usage credits. */
export async function readAnthropic(read: QuotaReadContext, fetch: typeof globalThis.fetch): Promise<QuotaRead> {
	if (read.account.method === "api_key") {
		return { kind: "unavailable", why: { why: "api_key" } };
	}
	const { auth } = await read.authorize();
	const token = auth.apiKey;
	if (token === undefined || token === "") throw new Error("Anthropic: the account gave no sign-in to read its usage");
	const headers = {
		Authorization: `Bearer ${token}`,
		Accept: "application/json",
		"anthropic-version": "2023-06-01",
		"anthropic-beta": OAUTH_BETA,
		"User-Agent": USER_AGENT,
	};
	const refused = (status: number) =>
		status === 401
			? "Anthropic refused the sign-in: sign in to the Anthropic provider again"
			: status === 403
				? "Anthropic refused to tell this account's usage"
				: status === 429
					? "Anthropic asked to wait before reading the usage again"
					: `Anthropic answered ${status} for the usage`;
	try {
		const usage = await fetchJson(fetch, USAGE_URL, headers, read.context);
		// The plan changes rarely and a failed profile read only leaves it out.
		const profile = await fetchJson(fetch, PROFILE_URL, headers, read.context).catch(() => undefined);
		const root = record(usage);
		return {
			kind: "reading",
			windows: anthropicWindows(usage),
			credits: null,
			resets: anthropicResets(root?.cedar_ember),
			spend: anthropicSpend(root?.spend),
			plan: anthropicPlan(profile),
			peakPricing: null,
		};
	} catch (error) {
		throw new Error(`Anthropic: ${failureWords(error, refused)}`);
	}
}

/**
 * The limits of a usage answer: the generic `limits` array when the service gives it (it carries the model-scoped
 * weekly limits under stable kinds), else the legacy per-model keys.
 */
export function anthropicWindows(body: unknown): QuotaWindow[] {
	const root = record(body);
	if (root === undefined) return [];
	const limits = Array.isArray(root.limits) ? root.limits : [];
	const windows = limits.flatMap((entry, index): QuotaWindow[] => {
		const limit = record(entry);
		const percent = numberField(limit, "percent");
		const kind = limitKind(limit?.kind);
		if (limit === undefined || percent === undefined || kind === undefined) return [];
		const family = stringField(record(record(limit.scope)?.model), "display_name");
		const model = family?.trim() || undefined;
		const label = kind === "five_hours" ? "5-hour limit" : `Weekly limit${model === undefined ? "" : ` · ${model}`}`;
		const allowance = allowanceOf(root.weekly_scoped_shares, index);
		return [
			{
				label,
				period: kind,
				used: clampPercent(percent) / 100,
				resetsAt: timeField(limit.resets_at) ?? null,
				...(limit.resets_at === null ? { started: false } : {}),
				...(model === undefined ? {} : { model }),
				...(allowance === undefined ? {} : { allowanceOfWeekly: clampPercent(allowance) }),
			},
		];
	});
	if (windows.length > 0) return windows;
	const legacy: readonly [string, QuotaWindow["period"], string][] = [
		["five_hour", "five_hours", "5-hour limit"],
		["seven_day", "week", "Weekly limit"],
		["seven_day_sonnet", "week", "Weekly limit · Sonnet"],
		["seven_day_opus", "week", "Weekly limit · Opus"],
	];
	return legacy.flatMap(([key, period, label]): QuotaWindow[] => {
		const window = record(root[key]);
		const utilization = numberField(window, "utilization");
		if (window === undefined || utilization === undefined) return [];
		const model = key.startsWith("seven_day_") ? key.slice("seven_day_".length) : undefined;
		return [
			{
				label,
				period,
				used: clampPercent(utilization) / 100,
				resetsAt: timeField(window.resets_at) ?? null,
				...(window.resets_at === null ? { started: false } : {}),
				...(model === undefined ? {} : { model }),
			},
		];
	});
}

/** A generic limit's kind: the five-hour limit, the account's week, or a family's week. */
function limitKind(value: unknown): QuotaWindow["period"] | undefined {
	if (value === "session") return "five_hours";
	if (value === "weekly_all" || value === "weekly_scoped") return "week";
	return undefined;
}

/** A scoped limit's share of the weekly limit, by its index among the limits; `undefined` when none is stated. */
function allowanceOf(shares: unknown, index: number): number | undefined {
	if (!Array.isArray(shares)) return undefined;
	for (const entry of shares) {
		const share = record(entry);
		if (numberField(share, "limit_index") === index) return numberField(share, "allowance_percent_of_weekly");
	}
	return undefined;
}

/** The plan from an OAuth profile: the organization's type (`claude_pro`) with its subscription status as detail. */
function anthropicPlan(body: unknown): QuotaPlan | null {
	const organization = record(record(body)?.organization);
	const id = stringField(organization, "organization_type");
	if (id === undefined) return null;
	const detail = stringField(organization, "subscription_status");
	return { id: id.slice(0, 60), ...(detail === undefined ? {} : { detail: detail.slice(0, 60) }) };
}

/** The usage credits after the plan (`spend`): whether they're enabled and how much is used, in the provider's currency. */
function anthropicSpend(value: unknown): QuotaSpend | null {
	const spend = record(value);
	const used = record(spend?.used);
	const amountMinor = numberField(used, "amount_minor");
	const currency = stringField(used, "currency");
	if (spend === undefined || amountMinor === undefined || currency === undefined) return null;
	const exponent = numberField(used, "exponent");
	const scale = exponent === undefined ? 2 : Math.min(6, Math.max(0, Math.round(exponent)));
	return { enabled: spend.enabled === true, used: amountMinor / 10 ** scale, currency: currency.slice(0, 16) };
}

/** The banked limit resets of the `cedar_ember` object: each grant with resets left, and when the soonest ends. */
function anthropicResets(value: unknown): QuotaResets | null {
	const root = record(value);
	if (root === undefined || !Array.isArray(root.grants)) return null;
	const grants: QuotaResetGrant[] = root.grants.flatMap((entry): QuotaResetGrant[] => {
		const grant = record(entry);
		if (grant === undefined || numberField(grant, "resets_left") === 0) return [];
		const raw = typeof grant.label === "string" ? grant.label.trim() : "";
		const expiresAt = timeField(grant.ends_at);
		return [
			{ label: raw === "" ? "Limit reset" : raw.slice(0, 80), ...(expiresAt === undefined ? {} : { expiresAt }) },
		];
	});
	if (grants.length === 0) return null;
	const expiries = grants.flatMap((grant) => (grant.expiresAt === undefined ? [] : [grant.expiresAt]));
	return {
		availableCount: grants.length,
		...(expiries.length === 0 ? {} : { nearestExpiry: Math.min(...expiries) as EpochMs }),
		grants,
	};
}
