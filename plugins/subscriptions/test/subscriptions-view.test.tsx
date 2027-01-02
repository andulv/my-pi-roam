// The pane, the composer's gauge and the modal route in a page of a real browser on a real server. What the providers
// would answer is the test's: no account of anybody's is asked.
// roam-test: plugins node_modules/@earendil-works/pi-roam/src/api/v1/testing/faux-model-provider
import assert from "node:assert/strict";
import { it } from "node:test";
import { BACKGROUND_CONTEXT, type SessionId, type WorkspaceId, withTicks } from "@earendil-works/pi-roam/v1";
import { ModelProvider, type ProviderId } from "@earendil-works/pi-roam/v1/providers";
import { AgentKind } from "@earendil-works/pi-roam/v1/sessions";
import { DESKTOP, ids, PHONE, ROOT_CONVERSATION } from "@earendil-works/pi-roam/v1/testing";
import { type ComponentPage, componentPage } from "@earendil-works/pi-roam/v1/testing/component";
import { useHostedRoute, useRegistry } from "@earendil-works/pi-roam/v1/web";
import { PageRoot } from "@earendil-works/pi-roam/v1/web/kit";
import { type SessionSide, SessionSideProvider } from "@earendil-works/pi-roam/v1/web/transcript";
import { waitFor } from "@testing-library/dom";
import { type SubscriptionAccount, Subscriptions } from "../contract.ts";
import { SubscriptionsPane } from "../contract.web.ts";
import { ComposerQuotaGauge, gaugeFigures } from "../gauge.tsx";
import { SubscriptionsSidePane } from "../web.tsx";
import { answering } from "./answers.ts";
import { quotaSession } from "./quota-session.node.ts";

const HOUR = 3_600_000;

function account(
	providerId: ProviderId,
	provider: SubscriptionAccount["provider"],
	accountName: string,
	usage: SubscriptionAccount["usage"],
): SubscriptionAccount {
	return { providerId, provider, accountName, usage, stale: false, error: null };
}

/** A five-hour window an hour from its reset (four hours in), 7% used: comfortably within the pace. */
const ON_TRACK = {
	limitName: "GLM",
	meteredFeature: null,
	kind: "primary",
	usedPercent: 7,
	durationSeconds: 5 * 3600,
	resetsAt: new Date(Date.now() + HOUR).toISOString(),
} as const;

function zaiAccount(providerId: ProviderId, name = "Z.AI"): SubscriptionAccount {
	return account(providerId, "zai", name, {
		plan: "pro",
		checkedAt: new Date().toISOString(),
		allowed: null,
		limitReached: null,
		windows: [
			ON_TRACK,
			{
				limitName: "GLM",
				meteredFeature: null,
				kind: "secondary",
				usedPercent: 21,
				durationSeconds: 7 * 86_400,
				resetsAt: new Date(Date.now() + 6 * 24 * HOUR).toISOString(),
			},
			{
				limitName: "Web searches",
				meteredFeature: "web_searches",
				kind: "secondary",
				usedPercent: 3.2,
				durationSeconds: null,
				resetsAt: new Date(Date.now() + 16 * 24 * HOUR).toISOString(),
			},
			// A model-scoped window never used: folded away, not shown at zero.
			{
				limitName: "GLM",
				meteredFeature: "codex",
				kind: "secondary",
				usedPercent: 0,
				durationSeconds: 7 * 86_400,
				resetsAt: new Date(Date.now() + 6 * 24 * HOUR).toISOString(),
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
				remaining: 968,
				remainingPercent: 96.8,
				remainingPercentSource: "quantity-estimate",
				unlimited: false,
				overageCount: null,
				overagePermitted: null,
				creditsUsed: 32,
				resetsAt: new Date(Date.now() + 16 * 24 * HOUR).toISOString(),
			},
		],
		details: [{ label: "Peak pricing", value: "×3 Mon–Fri, 14:00–18:00 (UTC+8)" }],
	});
}

const RADIUS_ACCOUNT = account(ids.thing("radius", ModelProvider), "radius", "Radius Credits", {
	plan: null,
	checkedAt: new Date().toISOString(),
	allowed: null,
	limitReached: null,
	windows: [],
	balance: { currency: "USD", available: 84.2, monthSpend: 15.8 },
});

const OPENAI_ACCOUNT = account(ids.thing("openai", ModelProvider), "openai", "OpenAI", null);

const copilotId = ids.thing("copilot", ModelProvider);

/** A Copilot quota with 11% of its month elapsed and 15% used: near the pace. */
const COPILOT_ACCOUNT = account(copilotId, "github-copilot", "GitHub Copilot", {
	plan: "individual_pro",
	checkedAt: "2026-12-23T16:00:00Z",
	allowed: true,
	limitReached: false,
	windows: [
		{
			periodBasis: "calendar-month-estimate",
			limitName: "Premium requests",
			meteredFeature: "premium_models",
			kind: "primary",
			usedPercent: 15,
			durationSeconds: 30 * 86_400,
			resetsAt: new Date(Date.now() + 26.7 * 24 * HOUR).toISOString(),
		},
	],
	allowances: [
		{
			quotaId: "premium_models",
			sourceQuotaId: null,
			label: "Premium requests",
			unit: "requests",
			selected: true,
			entitlement: 300,
			remaining: 255,
			remainingPercent: 85,
			remainingPercentSource: "reported",
			unlimited: false,
			overageCount: null,
			overagePermitted: null,
			creditsUsed: 45,
			resetsAt: null,
		},
	],
});

let served: readonly SubscriptionAccount[] = [];
let listCalls = 0;

async function openedPage(
	accounts: readonly SubscriptionAccount[],
	address = "/",
	viewport: typeof PHONE | typeof DESKTOP = DESKTOP,
): Promise<ComponentPage> {
	served = accounts;
	listCalls = 0;
	const page = await componentPage({
		as: "owner",
		builtIns: [
			"things",
			"chrome",
			"commands",
			"preferences",
			"providers",
			"sessions",
			"transcript",
			"mentions",
			"layout",
			"coding",
		],
		address,
		viewport,
	});
	answering(page, Subscriptions, {
		list: async () => {
			listCalls++;
			return { accounts: [...served] };
		},
	});
	return page;
}

function Root() {
	const Page = useRegistry(PageRoot);
	return Page === undefined ? null : <Page />;
}

const ROUTE = { parse: () => ({ value: undefined, inner: [] }), format: () => [] };

function Pane({ session }: { readonly session: SessionId }) {
	const route = useHostedRoute(ROUTE, [], () => {});
	return <SubscriptionsSidePane conversation={ROOT_CONVERSATION} route={route} session={session} />;
}

it("shows every provider as an open card: its windows as rows with their figures, counts and facts, the unused folded away", async () => {
	const page = await openedPage([zaiAccount(ids.thing("zai", ModelProvider)), RADIUS_ACCOUNT, OPENAI_ACCOUNT]);
	const { session } = await quotaSession(page.team);
	page.render(<Pane session={session} />);
	const { screen } = page;
	const zai = (await screen.findByRole("region", { name: "Z.AI" })) as HTMLElement;
	assert.equal(document.querySelectorAll("[data-subscription-account]").length, 3, "a card per account");
	assert.ok(screen.getByRole("region", { name: "Radius Credits" }));
	assert.ok(screen.getByRole("region", { name: "OpenAI" }));

	await waitFor(() => assert.equal(listCalls, 1));
	// The rows a card shows: those not folded away under a closed details.
	const rows = [...zai.querySelectorAll<HTMLElement>("[data-subscription-window]")].filter(
		(row) => row.closest("details:not([open])") === null,
	);
	assert.equal(
		zai.querySelectorAll("details:not([open]) [data-subscription-window]").length,
		1,
		"the never-used window is folded away",
	);
	await waitFor(() => assert.equal(rows.length, 3));
	assert.deepEqual(
		rows.map((row) => row.getAttribute("data-subscription-window")),
		["GLM", "GLM", "Web searches"],
	);
	// Four of five hours elapsed, 7% used: within the pace, so no note; the reset time beside the bar.
	const first = rows[0];
	assert.equal(
		first?.querySelector("[data-pace]")?.getAttribute("data-pace") ?? first?.getAttribute("data-pace"),
		"on-track",
	);
	assert.match(first?.textContent ?? "", /GLM · 5h/);
	assert.match(first?.textContent ?? "", /4 of 5 hours · 7% used/);
	assert.doesNotMatch(first?.textContent ?? "", /pace|limit/);
	assert.ok(first?.querySelector("[role='meter'], [role='progressbar']"), "the bar is a meter");
	assert.equal(first?.querySelectorAll(".tick, [class*='tick']").length, 1, "the period's tick");
	// The month's searches count against their limit.
	assert.match(rows[2]?.textContent ?? "", /Web searches/);
	assert.match(rows[2]?.textContent ?? "", /32 \/ 1,000 · 3.2% used/);
	// The never-used model window folds away; the peak-pricing note is a fact.
	assert.match(zai.textContent ?? "", /Unused limits \(1\)/);
	assert.match(zai.textContent ?? "", /Peak pricing/);
	assert.match(zai.textContent ?? "", /×3 Mon–Fri/);
	assert.match(
		zai.querySelector("[data-subscription-heading]")?.textContent ?? "",
		/Pro/,
		"the plan, capitalised, as the chip",
	);
	assert.match(
		zai.querySelector("[data-subscription-heading]")?.textContent ?? "",
		/zai/,
		"the provider under its name",
	);

	// A balance-only card shows the balance in its heading and the facts under it.
	const radius = screen.getByRole("region", { name: "Radius Credits" });
	assert.match(radius.textContent ?? "", /\$84\.20/);
	assert.match(radius.textContent ?? "", /Available credit/);
	assert.match(radius.textContent ?? "", /Spent this month/);
	// ChatGPT's sign-in has no usage of its own: the link, and no false error.
	const openai = screen.getByRole("region", { name: "OpenAI" });
	const link = openai.querySelector("a");
	assert.equal(link?.href, "https://chatgpt.com/settings/usage");
	assert.doesNotMatch(openai.textContent ?? "", /Unavailable|% left|Stale/);

	assert.match(document.querySelector("[data-subscriptions-status]")?.textContent ?? "", /3 accounts · checked/);
	assert.match(document.querySelector("[data-subscriptions-panel]")?.textContent ?? "", /Now /);
});

it("marks the conversation's provider, never folds it, and folds another card from its heading", async () => {
	const page = await openedPage([COPILOT_ACCOUNT, RADIUS_ACCOUNT]);
	const { session, providers } = await quotaSession(page.team);
	served = [
		{ ...COPILOT_ACCOUNT, providerId: providers[0] },
		{ ...RADIUS_ACCOUNT, providerId: providers[1] },
	];
	page.render(<Pane session={session} />);
	const { screen, user } = page;
	const active = (await screen.findByRole("region", { name: "GitHub Copilot" })) as HTMLElement;
	await waitFor(() => assert.ok(active.hasAttribute("data-subscription-active")));
	assert.match(active.textContent ?? "", /\(in use\)/);
	// 15% used with 11% of the month gone: near the pace, said under the bar; the count leads the value.
	await waitFor(() =>
		assert.match(active.querySelector("[data-subscription-window]")?.textContent ?? "", /45 \/ 300/),
	);
	const row = active.querySelector<HTMLElement>("[data-subscription-window]");
	assert.equal(row?.getAttribute("data-pace"), "caution");
	assert.match(row?.textContent ?? "", /Premium requests/);
	assert.match(row?.textContent ?? "", /45 \/ 300 · 15% used/);
	assert.match(row?.textContent ?? "", /ahead of pace/);
	assert.equal(active.querySelector("[data-subscription-heading] button"), null, "the active card does not fold");

	const radius = screen.getByRole("region", { name: "Radius Credits" }) as HTMLElement;
	const toggle = radius.querySelector<HTMLButtonElement>("[data-subscription-heading] button");
	assert.ok(toggle, "another card folds");
	assert.equal(toggle.getAttribute("aria-expanded"), "true");
	assert.ok(radius.querySelector("[data-subscription-window], dl"), "open: its facts show");
	await user.click(toggle);
	await waitFor(() => assert.equal(toggle.getAttribute("aria-expanded"), "false"));
	assert.equal(radius.querySelector("dl"), null, "folded: nothing under the heading");
	assert.match(radius.textContent ?? "", /\$84\.20/, "the balance stays in the heading");
});

it("keeps the last figures, marked stale, with the error when a later check fails", async () => {
	// The first answer carries the figures; every later one fails.
	served = [COPILOT_ACCOUNT, RADIUS_ACCOUNT];
	const page = await componentPage({
		as: "owner",
		builtIns: [
			"things",
			"chrome",
			"commands",
			"preferences",
			"providers",
			"sessions",
			"transcript",
			"mentions",
			"layout",
			"coding",
		],
	});
	answering(page, Subscriptions, {
		list: async () => {
			listCalls++;
			if (listCalls > 1) throw new Error("GitHub could not be reached.");
			return { accounts: [...served] };
		},
	});
	const { session } = await quotaSession(page.team);
	page.render(<Pane session={session} />);
	await waitFor(() => assert.equal(document.querySelectorAll("[data-subscription-account]").length, 2));
	const refresh = document.querySelector<HTMLButtonElement>("[data-subscriptions-refresh]");
	assert.ok(refresh);
	await waitFor(() => assert.equal(refresh.disabled, false));
	await page.user.click(refresh);
	await waitFor(() => assert.match(document.body.textContent ?? "", /Stale reading/));
	assert.equal(document.querySelectorAll("[data-subscription-account]").length, 2, "the cards stay");
	assert.match(document.querySelector("[data-error-line]")?.textContent ?? "", /could not check/i);
});

it("says so when no supported account is connected", async () => {
	const page = await openedPage([]);
	const { session } = await quotaSession(page.team);
	page.render(<Pane session={session} />);
	await page.screen.findByText("No supported subscription or credit accounts connected.");
	assert.equal(document.querySelector("[data-subscription-account]"), null);
});

/** Has `session` go on with a model of `provider`, as its model picker does. */
async function switchModel(page: ComponentPage, session: SessionId, provider: ProviderId): Promise<void> {
	const workspace = session as string as WorkspaceId;
	const agent = (await page.things.placesIn(workspace)).find(({ kind }) => kind === AgentKind.name)!.thing;
	const held = await page.host.get(AgentKind.contract, { workspace, thing: agent }, BACKGROUND_CONTEXT);
	const model = { provider, model: ids.model("faux-1"), thinking: "off" } as const;
	await withTicks(held, "configure")!.setModel({ model }, BACKGROUND_CONTEXT);
	held.release();
}

it("the composer's gauge shows the conversation's provider as a ring and a line, and its popover opens the pane", async () => {
	const page = await openedPage([COPILOT_ACCOUNT, RADIUS_ACCOUNT]);
	const { session, providers } = await quotaSession(page.team);
	const [first, second] = providers;
	served = [
		{ ...COPILOT_ACCOUNT, providerId: first },
		{ ...RADIUS_ACCOUNT, providerId: second },
	];
	const opened: unknown[] = [];
	const side = { area: "test", open: (entry: unknown) => opened.push(entry) } as unknown as SessionSide;
	function Gauge({
		target,
	}: {
		readonly target: { session: SessionId; conversation: typeof ROOT_CONVERSATION } | undefined;
	}) {
		return (
			<SessionSideProvider value={side}>
				<ComposerQuotaGauge
					focus={() => {}}
					insert={() => {}}
					where={{
						workspace: session as string as WorkspaceId,
						session: target?.session,
						conversation: target?.conversation,
					}}
				/>
			</SessionSideProvider>
		);
	}
	// Outside a session (a start screen's composer) the gauge draws nothing.
	page.render(<Gauge target={undefined} />);
	await page.loaded();
	assert.equal(document.querySelector("[data-subscriptions-gauge]"), null);

	page.render(<Gauge target={{ session, conversation: ROOT_CONVERSATION }} />);
	const gauge = await waitFor(() => {
		const element = document.querySelector<HTMLElement>("[data-subscriptions-gauge]");
		assert.ok(element, "the gauge shows for the conversation's provider");
		return element;
	});
	assert.equal(gauge.dataset.subscriptionsGauge, first);
	// The line sums the windows up; the worst pace colours it.
	assert.match(gauge.textContent ?? "", /30d 15%/);
	assert.equal(gauge.dataset.pace, "caution");
	assert.match(gauge.getAttribute("aria-label") ?? "", /^GitHub Copilot: 30d 15%$/);

	await page.user.click(gauge);
	const popover = await waitFor(() => {
		const element = document.querySelector<HTMLElement>("[data-subscriptions-popover]");
		assert.ok(element, "the popover opens");
		return element;
	});
	assert.match(popover.textContent ?? "", /Premium requests/);
	assert.match(popover.textContent ?? "", /45 \/ 300 · 15% used/);
	const openInSidebar = [...popover.querySelectorAll<HTMLButtonElement>("button")].find((button) =>
		/Open in sidebar/.test(button.textContent ?? ""),
	);
	assert.ok(openInSidebar, "the popover offers the pane");
	await page.user.click(openInSidebar);
	assert.deepEqual(opened, [SubscriptionsPane]);

	// A balance-only provider: the balance is the line; a provider without a reading: no gauge.
	await switchModel(page, session, second);
	await waitFor(() => assert.match(gauge.textContent ?? "", /\$84\.20/));
	assert.equal(gauge.dataset.pace, undefined);
});

it("the gauge's figures name the provider, and say why a reading is missing", () => {
	const now = Date.parse("2026-12-31T14:00:00Z");
	assert.equal(gaugeFigures(undefined, now).said, "");
	const zai = gaugeFigures(zaiAccount(ids.thing("zai", ModelProvider)), now);
	// The weekly window (21% used, 14% of the week gone) is near the pace, and colours the line.
	assert.equal(zai.pace, "caution");
	assert.match(zai.line, /^5h 7% · 7d 21% · Web 3.2%$/);
	assert.equal(gaugeFigures(RADIUS_ACCOUNT, now).line, "$84.20");
	const failed = gaugeFigures({ ...OPENAI_ACCOUNT, error: "Sign in to OpenAI again with ChatGPT." }, now);
	assert.equal(failed.pace, "high");
	assert.equal(failed.line, "");
	assert.match(failed.said, /Sign in to OpenAI again/);
});

it("the modal route shows the panel over the page, and closes from its button, Escape and Back", async () => {
	const page = await openedPage([RADIUS_ACCOUNT], "/?modal=catherder.subscriptions.panel");
	page.render(<Root />);
	await page.loaded();
	const modal = await waitFor(() => {
		const element = document.querySelector<HTMLElement>("[data-subscriptions-modal]");
		assert.ok(element, "the modal route draws the panel");
		return element;
	});
	await waitFor(() => assert.match(modal.textContent ?? "", /Radius Credits/));
	assert.match(modal.textContent ?? "", /Subscriptions/);
	assert.match(modal.querySelector("h2")?.textContent ?? "", /Subscriptions/, "the modal's title");
	await page.user.keyboard("{Escape}");
	await waitFor(() => assert.equal(document.querySelector("[data-subscriptions-modal]"), null));
	assert.equal(new URL(location.href).searchParams.get("modal"), null, "the address no longer names it");
});

it("on a phone the modal route is a sheet", async () => {
	const page = await openedPage([RADIUS_ACCOUNT], "/?modal=catherder.subscriptions.panel", PHONE);
	page.render(<Root />);
	await page.loaded();
	await waitFor(() => assert.ok(document.querySelector("[data-subscriptions-sheet]")));
	assert.equal(document.querySelector("[data-subscriptions-modal]"), null);
});
