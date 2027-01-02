// The sources' parses and the one request they share, on fixed answers: what each provider's service is read to, what is
// left out rather than guessed, and how a refusal is worded. No server and no network (`fetch` is a stand-in).

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import type { ProviderTypeId } from "@earendil-works/pi-roam/v1/providers";
import type { QuotaReadContext } from "../contract.server.ts";
import { anthropicWindows, readAnthropic } from "../sources/anthropic.ts";
import { githubCopilotSource } from "../sources/github-copilot.ts";
import { fetchJson, ServiceRefusal } from "../sources/http.ts";
import { accountIdOf, codexResets, codexWindows, readCodex } from "../sources/openai-codex.ts";
import { openCodeGoWindows, readOpenCodeGo } from "../sources/opencode-go.ts";
import { openRouterCredits, readOpenRouter } from "../sources/openrouter.ts";
import { businessFailure, readZai, zaiWindows } from "../sources/zai.ts";

/** A `fetch` answering each call in turn with `[status, body]`, then recording the request it had. */
function service(...answers: readonly [number, unknown][]): {
	fetch: typeof globalThis.fetch;
	requests: { url: string; headers: Record<string, string> }[];
} {
	const requests: { url: string; headers: Record<string, string> }[] = [];
	const fetch = (async (url: string | URL | Request, init?: RequestInit) => {
		requests.push({ url: String(url), headers: (init?.headers as Record<string, string>) ?? {} });
		const [status, body] = answers[requests.length - 1] ?? [500, {}];
		return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
	}) as typeof globalThis.fetch;
	return { fetch, requests };
}

/** A read context as the core hands one: a key through `authorize`, nothing else. */
function read(key = "test-key", baseUrl?: string): QuotaReadContext {
	return {
		// The ids are the test's own, cast here where they are made: the sources read the type and method only.
		account: {
			provider: "p" as QuotaReadContext["account"]["provider"],
			providerType: "faux" as ProviderTypeId,
			method: "oauth",
		},
		ctx: {} as QuotaReadContext["ctx"],
		context,
		authorize: async () => ({ auth: { apiKey: key, ...(baseUrl === undefined ? {} : { baseUrl }) } }),
		defaultBaseUrl: async () => undefined,
	};
}

describe("Codex", () => {
	it("reads the five-hour and weekly windows, the plan and the banked resets, with the account id from the token", async () => {
		const token = `x.${btoa(JSON.stringify({ "https://api.openai.com/auth": { chatgpt_account_id: "acct-1" } }))}.y`;
		const { fetch, requests } = service(
			[
				200,
				{
					plan_type: "plus",
					rate_limit: {
						primary_window: { used_percent: 3, reset_at: 1_800_000_000 },
						secondary_window: { percent_left: 93, reset_time_ms: null },
					},
				},
			],
			[
				200,
				{
					available_count: 2,
					credits: [
						{ id: "c1", status: "available", expires_at: "2027-01-05T00:00:00Z" },
						{ id: "c2", status: "used" },
					],
				},
			],
		);
		const answer = await readCodex(read(token), fetch);
		assert.equal(answer.kind, "reading");
		if (answer.kind !== "reading") return;
		assert.deepEqual(
			answer.windows.map(({ label, period, used, resetsAt, started }) => ({
				label,
				period,
				used,
				resetsAt,
				started,
			})),
			[
				{
					label: "5-hour limit",
					period: "five_hours",
					used: 0.03,
					resetsAt: 1_800_000_000_000,
					started: undefined,
				},
				{ label: "Weekly limit", period: "week", used: 0.07, resetsAt: null, started: false },
			],
		);
		assert.deepEqual(answer.plan, { id: "plus" });
		assert.equal(answer.resets?.availableCount, 2);
		assert.equal(answer.resets?.grants?.length, 1, "an unavailable credit isn't a grant");
		assert.equal(requests[0].headers["ChatGPT-Account-Id"], "acct-1");
		assert.equal(requests[0].headers.Authorization, `Bearer ${token}`);
	});

	it("says an API key's account is unavailable and asks nothing", async () => {
		const { fetch, requests } = service();
		const answer = await readCodex({ ...read(), account: { ...read().account, method: "api_key" } }, fetch);
		assert.deepEqual(answer, { kind: "unavailable", why: { why: "api_key" } });
		assert.equal(requests.length, 0);
	});

	it("words a refusal by its status and keeps the service's body out", async () => {
		const { fetch } = service([401, { detail: "token test-key leaked" }]);
		await assert.rejects(readCodex(read(), fetch), /Codex: ChatGPT refused the sign-in/);
	});

	it("reads the account id from the token's claim, and none from a token without one", () => {
		assert.equal(
			accountIdOf(`a.${btoa('{"https://api.openai.com/auth":{"chatgpt_account_id":"acct-9"}}')}.b`),
			"acct-9",
		);
		assert.equal(accountIdOf("not-a-jwt"), undefined);
		assert.equal(accountIdOf(`a.${btoa('{"other":1}')}.b`), undefined);
	});

	it("reads no window the service didn't tell of, and the weekly one by its length", () => {
		assert.deepEqual(
			codexWindows({
				rate_limit: {
					primary_window: { used_percent: 1 },
					secondary_window: { used_percent: 2, limit_window_seconds: 7 * 86_400 },
				},
			}).map((w) => w.period),
			["five_hours", "week"],
		);
		assert.deepEqual(
			codexWindows({ rate_limit: { primary_window: { reset_at: 1 } } }),
			[],
			"no used percent: no window",
		);
		assert.equal(codexResets({ credits: [] }), null);
	});
});

describe("Anthropic", () => {
	it("reads the generic limits with a family's name and its share of the week, and the reset grants and spend", async () => {
		const { fetch, requests } = service(
			[
				200,
				{
					limits: [
						{ kind: "session", percent: 35, resets_at: "2026-12-29T21:00:00Z" },
						{ kind: "weekly_all", percent: 10, resets_at: null },
						{
							kind: "weekly_scoped",
							percent: 55,
							resets_at: "2027-01-03T00:00:00Z",
							scope: { model: { display_name: "Opus" } },
						},
					],
					weekly_scoped_shares: [{ limit_index: 2, allowance_percent_of_weekly: 20 }],
					cedar_ember: {
						grants: [
							{ label: "Full reset", resets_left: 1, ends_at: "2027-01-10T00:00:00Z" },
							{ label: "Used", resets_left: 0 },
						],
					},
					spend: { enabled: true, used: { amount_minor: 1250, currency: "USD", exponent: 2 } },
				},
			],
			[200, { organization: { organization_type: "claude_pro", subscription_status: "active" } }],
		);
		const answer = await readAnthropic(read(), fetch);
		assert.equal(answer.kind, "reading");
		if (answer.kind !== "reading") return;
		assert.deepEqual(
			answer.windows.map(({ label, period, used, model, allowanceOfWeekly, started }) => ({
				label,
				period,
				used,
				model,
				allowanceOfWeekly,
				started,
			})),
			[
				{
					label: "5-hour limit",
					period: "five_hours",
					used: 0.35,
					model: undefined,
					allowanceOfWeekly: undefined,
					started: undefined,
				},
				{
					label: "Weekly limit",
					period: "week",
					used: 0.1,
					model: undefined,
					allowanceOfWeekly: undefined,
					started: false,
				},
				{
					label: "Weekly limit · Opus",
					period: "week",
					used: 0.55,
					model: "Opus",
					allowanceOfWeekly: 20,
					started: undefined,
				},
			],
		);
		assert.deepEqual(answer.resets?.grants, [{ label: "Full reset", expiresAt: Date.parse("2027-01-10T00:00:00Z") }]);
		assert.deepEqual(answer.spend, { enabled: true, used: 12.5, currency: "USD" });
		assert.deepEqual(answer.plan, { id: "claude_pro", detail: "active" });
		assert.match(requests[0].url, /\/api\/oauth\/usage\?cedar_ember=1$/);
	});

	it("falls back to the legacy per-model keys", () => {
		assert.deepEqual(
			anthropicWindows({
				five_hour: { utilization: 5, resets_at: "2026-12-29T20:00:00Z" },
				seven_day_opus: { utilization: 80 },
			}).map(({ label, used }) => ({ label, used })),
			[
				{ label: "5-hour limit", used: 0.05 },
				{ label: "Weekly limit · Opus", used: 0.8 },
			],
		);
	});

	it("says an API key's account is unavailable", async () => {
		const answer = await readAnthropic(
			{ ...read(), account: { ...read().account, method: "api_key" } },
			service().fetch,
		);
		assert.deepEqual(answer, { kind: "unavailable", why: { why: "api_key" } });
	});
});

describe("Z.AI", () => {
	it("reads the five-hour, weekly and web-search windows, the plan and the peak pricing, with a bearer on z.ai", async () => {
		const { fetch, requests } = service([
			200,
			{
				success: true,
				data: {
					level: "pro",
					limits: [
						{ type: "TOKENS_LIMIT", unit: 3, percentage: 1, nextResetTime: "2026-12-29T21:17:00Z" },
						{ type: "TOKENS_LIMIT", unit: 6, percentage: 1, nextResetTime: "2027-01-01T17:53:00Z" },
						{ type: "TIME_LIMIT", currentValue: 0, usage: 1000, nextResetTime: null },
					],
				},
			},
		]);
		const answer = await readZai(read("k", "https://api.z.ai/api/coding/paas/v4"), fetch);
		assert.equal(answer.kind, "reading");
		if (answer.kind !== "reading") return;
		assert.deepEqual(
			answer.windows.map(({ label, used, count, resetsAt }) => ({
				label,
				used,
				count,
				reset: resetsAt === null ? null : "at",
			})),
			[
				{ label: "5-hour limit", used: 0.01, count: undefined, reset: "at" },
				{ label: "Weekly limit", used: 0.01, count: undefined, reset: "at" },
				{ label: "Monthly web searches", used: undefined, count: { used: 0, limit: 1000 }, reset: "at" },
			],
		);
		assert.deepEqual(answer.plan, { id: "pro" });
		assert.deepEqual(answer.peakPricing, {
			utcStartHour: 6,
			hours: 4,
			weekdaysOnly: true,
			tzOffsetMinutes: 480,
			factor: 3,
		});
		assert.equal(requests[0].url, "https://api.z.ai/api/monitor/usage/quota/limit");
		assert.equal(requests[0].headers.Authorization, "Bearer k");
	});

	it("sends the raw key to the China station and reads the provider's own address when the auth gives none", async () => {
		const { fetch, requests } = service([200, { code: 200, data: { limits: [] } }]);
		const ctx = read("k");
		await readZai({ ...ctx, defaultBaseUrl: async () => "https://open.bigmodel.cn/api/coding/paas/v4" }, fetch);
		assert.equal(requests[0].headers.Authorization, "k");
		assert.equal(requests[0].url, "https://open.bigmodel.cn/api/monitor/usage/quota/limit");
	});

	it("surfaces a business failure that comes with HTTP 200, instead of reading it as empty data", () => {
		assert.match(
			businessFailure({ success: false, error: { message: "Invalid API key" } }) ?? "",
			/Z.AI rejected the usage request: Invalid API key/,
		);
		assert.equal(businessFailure({ code: 200, success: true }), undefined);
		assert.deepEqual(zaiWindows({ data: { limits: [] } }), []);
	});
});

describe("OpenCode Go", () => {
	it("reads the three meters, a rate-limited one marked, and words a key without a Go subscription", async () => {
		const { fetch } = service([
			200,
			{
				usage: {
					rolling: { percent: 0, resetsAt: "2026-12-30T03:30:00Z", status: "ok" },
					weekly: { percent: 100, resetsAt: "2027-01-04T00:00:00Z", status: "rate-limited" },
					monthly: { status: "ok" },
				},
			},
		]);
		const answer = await readOpenCodeGo(read(), fetch);
		assert.equal(answer.kind, "reading");
		if (answer.kind !== "reading") return;
		assert.deepEqual(
			answer.windows.map(({ period, used, limited }) => ({ period, used, limited })),
			[
				{ period: "five_hours", used: 0, limited: undefined },
				{ period: "week", used: 1, limited: true },
			],
			"a meter without a percent is left out",
		);
		const refused = service([403, {}]);
		await assert.rejects(
			readOpenCodeGo(read(), refused.fetch),
			/OpenCode Go: this OpenCode key has no Go subscription/,
		);
		assert.deepEqual(openCodeGoWindows({}), []);
	});
});

describe("OpenRouter", () => {
	it("reads the credit and the key's spend and limit", async () => {
		const { fetch } = service(
			[200, { data: { total_credits: 110, total_usage: 10.23 } }],
			[200, { data: { usage_daily: 0.01, usage_weekly: 0.2, usage_monthly: 0.5, limit: 50, limit_remaining: 40 } }],
		);
		const answer = await readOpenRouter(read(), fetch);
		assert.equal(answer.kind, "reading");
		if (answer.kind !== "reading") return;
		assert.deepEqual(answer.credits, {
			remaining: 99.77,
			total: 110,
			currency: "USD",
			spentToday: 0.01,
			spentThisWeek: 0.2,
			spentThisMonth: 0.5,
			keyLimit: { limit: 50, remaining: 40 },
		});
	});

	it("fails when the credit answer tells no balance", async () => {
		await assert.rejects(
			readOpenRouter(read(), service([200, { data: {} }]).fetch),
			/OpenRouter: the credit answer told no balance/,
		);
		assert.equal(openRouterCredits({}, {}), null);
	});
});

describe("GitHub Copilot", () => {
	it("knows the account and says it can't be read: the GitHub sign-in itself isn't a model provider's to give", async () => {
		const source = githubCopilotSource();
		// A pi-ai provider's id, as a provider's info gives it.
		assert.equal(
			source.matches({
				provider: read().account.provider,
				providerType: "github-copilot" as ProviderTypeId,
				method: "oauth",
			}),
			true,
		);
		const answer = await source.read(read());
		assert.equal(answer.kind, "unavailable");
		if (answer.kind === "unavailable") assert.equal(answer.why.why, "not_readable");
	});
});

describe("the one request", () => {
	it("refuses a redirect's status as the service's refusal, and words a body that isn't JSON", async () => {
		const status = service([302, {}]);
		await assert.rejects(fetchJson(status.fetch, "https://example.test/", {}, context), ServiceRefusal);
		const notJson: typeof globalThis.fetch = (async () =>
			new Response("<html>", { status: 200 })) as typeof globalThis.fetch;
		await assert.rejects(fetchJson(notJson, "https://example.test/", {}, context), /wasn't JSON/);
	});
});
