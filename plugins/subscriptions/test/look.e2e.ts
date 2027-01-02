// Photographs the plugin where it draws, on the whole app as a person loads it (`openPage`): the composer's gauge and
// its popover, the pane beside a conversation and the modal route, on a desktop and on a phone. Not part of `npm test`
// (its name ends in `.e2e.ts`): run it by hand to look, with Chrome or Chromium (`CHROMIUM_BIN` names one it doesn't
// find by itself):
//
//   node --import @earendil-works/pi-roam/v1/testing/register --test test/look.e2e.ts
//
// The shots go to `/tmp/pi-roam-shots/` (`PI_ROAM_SHOTS` names another folder). No provider is asked: the plugin runs
// from a copy whose server answers readings this file writes, so the cards, the rings and the bars show as they would
// with accounts connected.

import { cp, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import { fileURLToPath } from "node:url";
import {
	BACKGROUND_CONTEXT as context,
	idOf,
	type SessionId,
	sessionOf,
	ThingsList,
	until,
	uuidv7,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import type { ProviderId } from "@earendil-works/pi-roam/v1/providers";
import { makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { AgentConversation, AgentKind, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	callAnswer,
	DESKTOP,
	ids,
	openPage,
	owner,
	PHONE,
	TEST_MODEL_PROVIDER,
	type TestServer,
	testModelProvider,
	within,
} from "@earendil-works/pi-roam/v1/testing";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const SHOTS = process.env.PI_ROAM_SHOTS ?? "/tmp/pi-roam-shots";
const HOUR = 3_600_000;

/** A copy of the plugin whose owner list answers the readings a file names, so no provider is asked. */
async function fixtureCopy(): Promise<{ folder: string; fixtures: string; remove(): Promise<void> }> {
	const folder = await mkdtemp(join(tmpdir(), "catherder-subscriptions-look-"));
	const fixtures = join(folder, "fixtures.json");
	try {
		await cp(ROOT, folder, {
			recursive: true,
			filter: (source) => {
				const relative = source.slice(ROOT.length);
				return (
					relative === "" ||
					(!relative.startsWith("node_modules") && !relative.startsWith("test") && !relative.startsWith("."))
				);
			},
		});
		await symlink(join(ROOT, "node_modules"), join(folder, "node_modules"), "dir");
		const server = join(folder, "server.ts");
		const source = await readFile(server, "utf8");
		const patched = source.replace(
			/accounts: await service\(providerId, refresh === true, \(\) =>[\s\S]*?\n\t\t\t\t\t\),/,
			'accounts: (JSON.parse(readFileSync(process.env.SUBSCRIPTIONS_FIXTURES!, "utf8")) as { providerId: unknown }[]).filter((account) => providerId === undefined || account.providerId === providerId),',
		);
		if (patched === source) throw new Error("The copy's server.ts has no owner list to patch.");
		await writeFile(server, `import { readFileSync } from "node:fs";\n${patched}`);
	} catch (error) {
		await rm(folder, { recursive: true, force: true });
		throw error;
	}
	return { folder, fixtures, remove: () => rm(folder, { recursive: true, force: true }) };
}

/** A project with a session on a faux provider whose agent opens the pane when written to. */
async function sessionIn(server: TestServer): Promise<{
	pi: string;
	home: string;
	session: SessionId;
	provider: ProviderId;
}> {
	const user = await owner(server, context);
	const by = { kind: "person", person: user.person } as const;
	const { pi, home } = await server.host.root(async (ctx) => {
		const things = await ctx.get(Things, {});
		const pi = await things.pi({}, ctx);
		const made = await makeWorkspace(
			things,
			Project,
			{ workspace: pi, name: "Home", input: { folder: ids.folder(process.cwd()) }, by },
			ctx,
		);
		return { pi, home: made.workspace };
	}, context);
	const script = [
		callAnswer("codemode", { code: 'await tools.catherder__subscriptions__pane__open({}); return "Opened.";' }),
		"Done.",
	];
	const provider = await testModelProvider(server, { workspace: home, by: user, script, name: "Faux Z.AI" }, context);
	const model = { provider, model: ids.model("faux-1"), thinking: "off" } as const;
	const session = await server.host.root(
		async (ctx) =>
			sessionOf(
				(
					await makeWorkspace(
						await ctx.get(Things, {}),
						SessionWorkspace,
						{ workspace: home, name: "Quotas", input: { model }, by },
						ctx,
					)
				).workspace,
			),
		context,
	);
	return { pi, home, session, provider };
}

/** Writes to `session`'s agent, so it runs its script and opens the pane. */
async function askToOpen(server: TestServer, session: SessionId): Promise<void> {
	const user = await owner(server, context);
	const client = await server.client(user, context);
	await client.root(async (ctx) => {
		const things = await ctx.get(ThingsList, { workspace: session, kind: AgentKind.name, from: "" });
		const [row] = (await until(things.list, (list) => list.rows.length > 0, within("the agent", ctx))).rows;
		const agent = await ctx.get(AgentKind.contract, { workspace: session, thing: idOf(AgentKind, row!)! });
		const conversation = (await until(agent.main, (key) => key !== null, within("main conversation", ctx)))!;
		const main = await ctx.get(AgentConversation, { session, conversation });
		const send = withTicks(main, "send")!;
		await send.submit({ parts: ["Open it."], requestId: uuidv7(), whenBusy: "steer" }, ctx);
	}, context);
}

it("photographs the composer's gauge, its popover, the pane and the modal route", async () => {
	const copy = await fixtureCopy();
	const page = await openPage(
		{ plugins: [copy.folder, TEST_MODEL_PROVIDER], as: (server, ctx) => owner(server, ctx), viewport: DESKTOP },
		context,
	);
	try {
		const { pi, home, session, provider } = await sessionIn(page.server);
		await writeFile(copy.fixtures, JSON.stringify(fixtures(provider)));
		process.env.SUBSCRIPTIONS_FIXTURES = copy.fixtures;
		await page.open(`/w/${pi}/${home}/${session}?app=pi.coding.app`);
		await page.browser.wait('document.querySelector("[data-subscriptions-gauge]") !== null');
		await page.browser.settled("[data-subscriptions-gauge]");
		await page.browser.screenshot(`${SHOTS}/subscriptions-composer.png`);
		await page.browser.click("[data-subscriptions-gauge]");
		await page.browser.wait('document.querySelector("[data-subscriptions-popover]") !== null');
		await page.browser.settled("[data-subscriptions-popover]");
		await page.browser.screenshot(`${SHOTS}/subscriptions-popover.png`);
		await askToOpen(page.server, session);
		await page.browser.wait('document.querySelector("[data-subscriptions-pane]") !== null');
		await page.browser.wait(
			'document.querySelectorAll("[data-subscriptions-pane] [data-subscription-account]").length >= 4',
		);
		await page.browser.settled("[data-subscriptions-pane]");
		await page.browser.screenshot(`${SHOTS}/subscriptions-pane.png`);
		await page.open(`/?modal=catherder.subscriptions.panel`);
		await page.browser.wait('document.querySelector("[data-subscriptions-modal]") !== null');
		await page.browser.settled("[data-subscriptions-modal]");
		// Elanor's modal moves into place; let its transition end before the shot.
		await page.browser.evaluate("new Promise((done) => setTimeout(done, 600))");
		await page.browser.screenshot(`${SHOTS}/subscriptions-modal.png`);
		await page.browser.size(PHONE);
		await page.open(`/?modal=catherder.subscriptions.panel`);
		await page.browser.wait('document.querySelector("[data-subscriptions-sheet]") !== null');
		await page.browser.settled("[data-subscriptions-sheet]");
		await page.browser.screenshot(`${SHOTS}/subscriptions-phone-sheet.png`);
	} finally {
		delete process.env.SUBSCRIPTIONS_FIXTURES;
		await page.close(context);
		await copy.remove();
	}
});

/** Four readings shaped as the adapters answer them: the session's provider as Z.AI's plan, Anthropic, OpenCode Go and a balance. */
function fixtures(sessionProvider: ProviderId): unknown[] {
	const now = Date.now();
	const reset = (hours: number) => new Date(now + hours * HOUR).toISOString();
	const checkedAt = new Date(now - 2 * 60_000).toISOString();
	return [
		{
			providerId: sessionProvider,
			thingKind: "pi.providers.zai",
			accountName: "Z.AI",
			provider: "zai",
			usage: {
				plan: "pro",
				checkedAt,
				allowed: null,
				limitReached: null,
				windows: [
					{
						limitName: "GLM",
						meteredFeature: null,
						kind: "primary",
						usedPercent: 7,
						durationSeconds: 5 * 3600,
						resetsAt: reset(1),
					},
					{
						limitName: "GLM",
						meteredFeature: null,
						kind: "secondary",
						usedPercent: 21,
						durationSeconds: 7 * 86_400,
						resetsAt: reset(6 * 24),
					},
					{
						limitName: "Web searches",
						meteredFeature: "web_searches",
						kind: "secondary",
						usedPercent: 4.2,
						durationSeconds: null,
						resetsAt: reset(16 * 24),
					},
				],
				allowances: [
					{
						quotaId: "web_searches",
						sourceQuotaId: "TIME_LIMIT",
						label: "Web searches",
						unit: "requests",
						selected: false,
						entitlement: 1000,
						remaining: 958,
						remainingPercent: 95.8,
						remainingPercentSource: "quantity-estimate",
						unlimited: false,
						overageCount: null,
						overagePermitted: null,
						creditsUsed: 42,
						resetsAt: reset(16 * 24),
					},
				],
				details: [{ label: "Peak pricing", value: "×3 Mon–Fri, 14:00–18:00 (UTC+8)" }],
			},
			stale: false,
			error: null,
		},
		{
			providerId: "00000000-0000-7000-8000-000000000002",
			thingKind: "pi.providers.anthropic",
			accountName: "Anthropic",
			provider: "anthropic",
			usage: {
				plan: "claude_pro",
				checkedAt,
				allowed: null,
				limitReached: null,
				windows: [
					{
						limitName: "Claude",
						meteredFeature: null,
						kind: "primary",
						usedPercent: 0,
						durationSeconds: 5 * 3600,
						resetsAt: reset(2.5),
					},
					{
						limitName: "Claude",
						meteredFeature: null,
						kind: "secondary",
						usedPercent: 3,
						durationSeconds: 7 * 86_400,
						resetsAt: reset(6 * 24 + 3),
					},
				],
				details: [{ label: "Extra usage", value: "Off" }],
			},
			stale: false,
			error: null,
		},
		{
			providerId: "00000000-0000-7000-8000-000000000003",
			thingKind: "pi.providers.opencode-go",
			accountName: "OpenCode Go",
			provider: "opencode-go",
			usage: {
				plan: null,
				checkedAt,
				allowed: true,
				limitReached: false,
				windows: [
					{
						limitName: "Rolling",
						meteredFeature: null,
						kind: "primary",
						usedPercent: 0,
						durationSeconds: 5 * 3600,
						resetsAt: reset(4),
					},
					{
						limitName: "Weekly",
						meteredFeature: null,
						kind: "secondary",
						usedPercent: 7,
						durationSeconds: 7 * 86_400,
						resetsAt: reset(2 * 24 + 11),
					},
					{
						periodBasis: "calendar-month-estimate",
						limitName: "Monthly",
						meteredFeature: null,
						kind: "secondary",
						usedPercent: 23,
						durationSeconds: 31 * 86_400,
						resetsAt: reset(14 * 24 + 3),
					},
				],
			},
			stale: false,
			error: null,
		},
		{
			providerId: "00000000-0000-7000-8000-000000000004",
			thingKind: "pi.providers.openrouter",
			accountName: "OpenRouter",
			provider: "openrouter",
			usage: {
				plan: null,
				checkedAt,
				allowed: null,
				limitReached: null,
				windows: [],
				balance: { currency: "USD", available: 12.4, monthSpend: 3.2 },
			},
			stale: false,
			error: null,
		},
	];
}
