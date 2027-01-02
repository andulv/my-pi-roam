import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import type { ProviderId } from "@earendil-works/pi-roam/v1/providers";
import {
	TEST_MODEL_PROVIDER,
	TEST_PLACES,
	testHarness,
	testPlugin,
	testServer,
} from "@earendil-works/pi-roam/v1/testing";
import { CODEMODE_TOOL_NAME, fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-roam/v1/worker";
import {
	fetchAnthropicSubscriptionUsage,
	fetchCodexSubscriptionUsage,
	fetchDeepSeekUsage,
	fetchGitHubCopilotSubscriptionUsage,
	fetchMoonshotUsage,
	fetchOpenCodeGoSubscriptionUsage,
	fetchOpenRouterUsage,
	fetchRadiusUsage,
	fetchXaiSubscriptionUsage,
	fetchZaiSubscriptionUsage,
} from "../adapters.ts";
import { estimatedTimeToHitLimitSeconds, usageWindowTiming } from "../contract.ts";
import { createSubscriptionService } from "../service.ts";
import { stagePlugin } from "./stage-plugin.ts";

function jsonResponse(body: unknown, status = 200, headers?: Record<string, string>): Response {
	return new Response(JSON.stringify(body), {
		status,
		headers: { "Content-Type": "application/json", ...headers },
	});
}

it("keeps Radius credentials on the configured HTTPS gateway and rejects invalid destinations before dispatch", async () => {
	const calls: string[] = [];
	const fetcher = async (url: string, init: RequestInit) => {
		calls.push(url);
		assert.equal(init.redirect, "error");
		return jsonResponse({
			currency: "USD",
			balance: { available: 2 },
			current_period: { ends_at: "", actual_charged: 0 },
		});
	};
	for (const raw of [
		"http://gateway.example",
		"https://invalid host",
		"ftp://gateway.example",
		"https://user@gateway.example",
	]) {
		await assert.rejects(fetchRadiusUsage("fixture", fetcher, raw), /HTTPS Radius gateway/);
	}
	assert.equal(calls.length, 0);
	await fetchRadiusUsage("fixture", fetcher, "gateway.example:9443/v1");
	assert.deepEqual(calls, ["https://gateway.example:9443/v1/billing"]);
});

it("normalises payloads across all thirteen Pi Roam subscription and credit usage adapters", async () => {
	const anthropic = await fetchAnthropicSubscriptionUsage("tok-ant", async () =>
		jsonResponse({
			five_hour: { utilization: 42, resets_at: "2026-12-23T20:00:00Z" },
			seven_day_opus: { utilization: 18, resets_at: "2026-12-28T00:00:00Z" },
			extra_usage: { is_enabled: true },
		}),
	);
	assert.equal(anthropic.windows.length, 2);
	assert.equal(anthropic.windows[0]?.limitName, "Claude");
	assert.equal(anthropic.windows[0]?.kind, "primary");
	assert.equal(anthropic.details?.[0]?.value, "On");

	const fakeJwt = `eyJhbGciOiJub25lIn0.${Buffer.from(
		JSON.stringify({ "https://api.openai.com/auth": { chatgpt_account_id: "acct_123" } }),
	).toString("base64url")}.sig`;
	const codex = await fetchCodexSubscriptionUsage(fakeJwt, async (_url, init) => {
		const h = new Headers(init.headers);
		assert.equal(h.get("ChatGPT-Account-Id"), "acct_123");
		return jsonResponse({
			plan_type: "pro",
			rate_limit: {
				allowed: true,
				limit_reached: false,
				primary_window: { used_percent: 31, limit_window_seconds: 18_000, reset_at: 1_798_060_000 },
			},
			credits: { unlimited: false, balance: "120.5" },
		});
	});
	assert.equal(codex.plan, "pro");
	assert.equal(codex.windows[0]?.usedPercent, 31);
	assert.equal(codex.credits?.balance, "120.5");

	const copilot = await fetchGitHubCopilotSubscriptionUsage("gho_123", async () =>
		jsonResponse({
			login: "octocat",
			chat_enabled: true,
			organization_login_list: ["acme"],
			copilot_plan: "enterprise",
			token_based_billing: true,
			quota_reset_date_utc: "2027-01-01T00:00:00Z",
			quota_snapshots: {
				premium_interactions: {
					entitlement: 1_000_000,
					remaining: 285_825.7,
					percent_remaining: 28.5,
					credits_used: 713_133,
					overage_permitted: true,
					snapshot_id: "snap_extra_field",
				},
			},
		}),
	);
	assert.equal(copilot.plan, "enterprise");
	assert.equal(copilot.windows[0]?.usedPercent, 71.5);

	const opencode = await fetchOpenCodeGoSubscriptionUsage("oc_123", async () =>
		jsonResponse({
			usage: {
				rolling: { status: "ok", percent: 25, resetsAt: "2026-12-23T21:00:00Z" },
				weekly: { status: "ok", percent: 12, resetsAt: "2026-12-28T00:00:00Z" },
				monthly: { status: "ok", percent: 8, resetsAt: "2027-01-01T00:00:00Z" },
			},
		}),
	);
	assert.equal(opencode.windows.length, 3);
	// The monthly meter's period is the month ending at its reset: 31 days to 1 January, an estimate.
	assert.equal(opencode.windows[2]?.durationSeconds, 31 * 86_400);
	assert.equal(opencode.windows[2]?.periodBasis, "calendar-month-estimate");

	const radius = await fetchRadiusUsage("rad_123", async () =>
		jsonResponse({
			currency: "USD",
			balance: { available: 42.5 },
			current_period: { ends_at: "2027-01-01T00:00:00Z", actual_charged: 7.5 },
		}),
	);
	assert.equal(radius.balance?.available, 42.5);
	assert.equal(radius.balance?.monthSpend, 7.5);

	const xai = await fetchXaiSubscriptionUsage("xai_123", async () =>
		jsonResponse({
			subscriptionTier: "SuperGrok",
			config: {
				currentPeriod: { start: "2026-12-01T00:00:00Z", end: "2027-01-01T00:00:00Z" },
				creditUsagePercent: 55,
				prepaidBalance: { val: 1500 },
			},
		}),
	);
	assert.equal(xai.plan, "SuperGrok");
	assert.equal(xai.windows[0]?.usedPercent, 55);
	assert.equal(xai.balance?.available, 15);

	const openrouter = await fetchOpenRouterUsage("or_123", async () =>
		jsonResponse({
			data: {
				usage: 15,
				limit: 50,
				limit_remaining: 35,
				usage_monthly: 10,
			},
		}),
	);
	assert.equal(openrouter.windows[0]?.usedPercent, 30);
	assert.equal(openrouter.balance?.available, 35);

	const deepseek = await fetchDeepSeekUsage("ds_123", async () =>
		jsonResponse({
			is_available: true,
			balance_infos: [
				{ currency: "USD", total_balance: "18.75", topped_up_balance: "20.00", granted_balance: "0.00" },
			],
		}),
	);
	assert.equal(deepseek.balance?.currency, "USD");
	assert.equal(deepseek.balance?.available, 18.75);

	const moonshot = await fetchMoonshotUsage("ms_123", async () =>
		jsonResponse({
			data: { available_balance: 32.4, cash_balance: 30.0, voucher_balance: 2.4 },
		}),
	);
	assert.equal(moonshot.balance?.currency, "USD");
	assert.equal(moonshot.balance?.available, 32.4);

	const moonshotCn = await fetchMoonshotUsage(
		"ms_cn_123",
		async (url) => {
			assert.equal(url, "https://api.moonshot.cn/v1/users/me/balance");
			return jsonResponse({ data: { available_balance: 88.0 } });
		},
		"cn",
	);
	assert.equal(moonshotCn.balance?.currency, "CNY");
	assert.equal(moonshotCn.balance?.available, 88);

	const zai = await fetchZaiSubscriptionUsage("zai-key", "zai", async (url, init) => {
		assert.equal(url, "https://api.z.ai/api/monitor/usage/quota/limit");
		assert.equal(new Headers(init.headers).get("Authorization"), "Bearer zai-key");
		return jsonResponse({
			success: true,
			data: {
				level: "pro",
				limits: [
					// As Z.AI answers: extra fields, and nulls where a plan has nothing to say.
					{
						type: "TOKENS_LIMIT",
						name: null,
						unit: 3,
						percentage: 49,
						currentValue: null,
						usage: null,
						nextResetTime: "2027-01-02T02:19:00Z",
						extra: true,
					},
					{ type: "TOKENS_LIMIT", unit: "6", percentage: "9.5", nextResetTime: 1_799_500_000 },
					{ type: "TIME_LIMIT", currentValue: 3, usage: 1000, nextResetTime: "2027-01-17T00:00:00Z" },
				],
			},
		});
	});
	assert.equal(zai.plan, "pro");
	assert.deepEqual(
		zai.windows.map((w) => [w.limitName, w.kind, w.usedPercent, w.durationSeconds]),
		[
			["GLM", "primary", 49, 18_000],
			["GLM", "secondary", 9.5, 7 * 86400],
			["Web searches", "secondary", 0.3, null],
		],
	);
	assert.deepEqual(zai.details, [{ label: "Peak pricing", value: "×3 Mon–Fri, 14:00–18:00 (UTC+8)" }]);
	// The month's web searches count against their limit, as the row's figures show them.
	assert.deepEqual(
		zai.allowances?.map(({ quotaId, entitlement, remaining, creditsUsed }) => [
			quotaId,
			entitlement,
			remaining,
			creditsUsed,
		]),
		[["web_searches", 1000, 997, 3]],
	);

	// The China station authenticates with the raw key, at its own address.
	const zaiCn = await fetchZaiSubscriptionUsage("cn-key", "zai-coding-cn", async (url, init) => {
		assert.equal(url, "https://open.bigmodel.cn/api/monitor/usage/quota/limit");
		assert.equal(new Headers(init.headers).get("Authorization"), "cn-key");
		return jsonResponse({ code: 200, data: { limits: [] } });
	});
	assert.deepEqual(zaiCn.windows, []);

	// A business failure in a 200 answer is an error, never "no data".
	await assert.rejects(
		fetchZaiSubscriptionUsage("bad", "zai", async () =>
			jsonResponse({ success: false, error: { message: "Invalid API key" } }),
		),
		/Z.AI rejected the usage request: Invalid API key/,
	);
});

it("keeps ChatGPT sign-in separate from Codex usage, including on manual refresh", async () => {
	const direct = {
		providerId: "direct" as ProviderId,
		accountName: "OpenAI",
		provider: "openai",
		status: "signedIn",
		// Simulate the old resolver passing a direct token without a Codex account claim.
		token: "header.e30.signature",
	} as const;
	const codex = {
		providerId: "codex" as ProviderId,
		accountName: "OpenAI Codex",
		provider: "openai-codex",
		token: "codex-token",
		accountId: "codex-account",
	} as const;
	const requests: string[][] = [];
	const poll = createSubscriptionService({
		listAccounts: async () => [direct, codex],
		fetcher: async (url, init) => {
			const headers = new Headers(init.headers);
			const auth = headers.get("Authorization");
			requests.push([url, auth ?? "", headers.get("ChatGPT-Account-Id") ?? ""]);
			if (auth !== "Bearer codex-token") return jsonResponse({}, 401);
			return jsonResponse({ plan_type: "pro" });
		},
	});

	const [chatgpt, metered] = await poll();
	assert.equal(chatgpt?.error, null);
	assert.equal(chatgpt?.usage, null);
	assert.equal(chatgpt?.providerId, direct.providerId);
	assert.equal(metered?.usage?.plan, "pro");
	assert.deepEqual(await poll(direct.providerId, true), [chatgpt]);
	assert.deepEqual(requests, [["https://chatgpt.com/backend-api/wham/usage", "Bearer codex-token", "codex-account"]]);
	assert.ok(!JSON.stringify(chatgpt).includes(direct.token));
});

it("asks for ChatGPT sign-in only when Pi Roam requires it", async () => {
	const poll = createSubscriptionService({
		listAccounts: async () => [
			{ providerId: "direct" as ProviderId, accountName: "Work", provider: "openai", status: "signInAgain" },
		],
	});
	const [account] = await poll();
	assert.equal(account?.error, "Sign in to OpenAI again with ChatGPT.");
	assert.equal(account?.usage, null);
});

it("computes linear pacing, caches with Retry-After cooldowns, and scrubs secrets from errors", async () => {
	const timing = usageWindowTiming(
		{
			limitName: "Claude",
			meteredFeature: null,
			kind: "primary",
			usedPercent: 60,
			durationSeconds: 3600,
			resetsAt: "2026-12-23T18:00:00Z",
		},
		new Date("2026-12-23T17:30:00Z"),
	);
	assert.equal(timing.state, "active");
	if (timing.state === "active") {
		assert.equal(Math.round(timing.elapsedPercent), 50);
		assert.equal(Math.round(timing.paceDifferencePoints ?? 0), 10);
	}
	const est = estimatedTimeToHitLimitSeconds({
		reported: {
			limitName: "Claude",
			meteredFeature: null,
			kind: "primary",
			usedPercent: 60,
			durationSeconds: 3600,
			resetsAt: "2026-12-23T18:00:00Z",
		},
		timing,
	});
	assert.equal(Math.round(est), 1200);

	let clock = 1_000_000;
	let calls = 0;
	let shouldFail = false;
	const p1 = "prov-ant-1" as ProviderId;

	const poll = createSubscriptionService({
		now: () => clock,
		listAccounts: async () => [
			{
				providerId: p1,
				accountName: "Anthropic Work",
				provider: "anthropic",
				token: "secret-ant-token",
			},
		],
		fetcher: async () => {
			calls++;
			if (shouldFail) {
				return jsonResponse({ error: "rate limited Bearer secret-ant-token" }, 429, { "Retry-After": "120" });
			}
			return jsonResponse({
				five_hour: { utilization: 25, resets_at: "2026-12-23T20:00:00Z" },
			});
		},
	});

	const first = await poll();
	assert.equal(calls, 1);
	assert.equal(first[0]?.accountName, "Anthropic Work");
	assert.equal(first[0]?.stale, false);

	// Within 60s Anthropic cooldown, even manual=true returns cached result without hitting upstream
	clock += 30_000;
	await poll(undefined, true);
	assert.equal(calls, 1);

	// Past 60s cooldown, manual=true refreshes; on 429, preserves cached usage as stale and honours Retry-After
	clock += 35_000;
	shouldFail = true;
	const staleRes = await poll(undefined, true);
	assert.equal(calls, 2);
	assert.equal(staleRes[0]?.stale, true);
	assert.equal(staleRes[0]?.usage?.windows[0]?.usedPercent, 25);
	assert.ok(!staleRes[0]?.error?.includes("secret-ant-token"));
});

it("builds and loads the server facet, and executes catherder__subscriptions__pane__close in Code Mode", async () => {
	const isolated = await mkdtemp(join(tmpdir(), "subscriptions-isolated-"));
	const pluginDir = await stagePlugin(isolated, "subscriptions");
	const tested = await testPlugin(pluginDir, { kind: "server" }, context);
	await tested.close(context);

	const server = await testServer({ plugins: [isolated, TEST_MODEL_PROVIDER, TEST_PLACES] }, context);
	try {
		const harness = await testHarness(server, { plugins: [isolated, TEST_PLACES] }, context);
		try {
			harness.respond([
				() =>
					fauxAssistantMessage(
						fauxToolCall(CODEMODE_TOOL_NAME, {
							code: `
								await tools.catherder__subscriptions__pane__open({});
								return await tools.catherder__subscriptions__pane__close({});
							`,
						}),
						{ stopReason: "toolUse" },
					),
				() => fauxAssistantMessage("Closed Subscriptions pane."),
			]);
			const sub = await harness.ask("Open and close Subscriptions pane", context);
			assert.equal(sub.status, "done");
		} finally {
			await harness.close(context);
		}
	} finally {
		await server.close(context);
		await rm(isolated, { recursive: true, force: true });
	}
});
