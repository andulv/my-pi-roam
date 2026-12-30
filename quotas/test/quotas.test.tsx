// The page in a real Chromium on a real server (`componentPage`): a window row draws its elapsed period, its value by
// its pace, its reset time and its notes; a provider's card, held by the page, says so when no source knows the
// provider (the hold, the admission and the list all real). Needs Chrome or Chromium (`CHROMIUM_BIN` names one it
// doesn't find by itself).

import assert from "node:assert/strict";
import { it } from "node:test";
import type { EpochMs } from "@earendil-works/pi-roam/v1";
import type { ProviderId } from "@earendil-works/pi-roam/v1/providers";
import { builtInKindOf } from "@earendil-works/pi-roam/v1/providers";
import { componentPage } from "@earendil-works/pi-roam/v1/testing/component";
import { QuotaCard } from "../quota-card.tsx";
import { QuotaList } from "../quota-list.tsx";
import { QuotaWindow } from "../quotas-window.tsx";

/** A Thursday afternoon, so reset times read as weekdays. */
const NOW = Date.parse("2026-12-31T14:00:00Z") as EpochMs;

/** A five-hour window an hour from its reset (four hours in), 80% used, with every note a window can carry. */
const WINDOW = {
	label: "5-hour limit",
	period: "five_hours",
	used: 0.8,
	resetsAt: (NOW + 60 * 60_000) as EpochMs,
	started: false,
	limited: true,
} as const;

it("draws a window: its elapsed period, its value by its pace, its reset time and its notes", async () => {
	const page = await componentPage({ as: "participant" });
	page.render(<QuotaWindow now={NOW} window={WINDOW} />);
	await page.loaded();
	await page.screen.findByText("5-hour limit");
	// Four of five hours elapsed, 80% used: well ahead of the pace, and said so.
	await page.screen.findByText("4 of 5 hours - 80% used");
	const bar = document.querySelector("[role='meter']");
	assert.ok(bar, "the bar is a meter");
	// 80% used 80% of the way in is near the pace, not past it.
	assert.match(
		bar?.getAttribute("aria-label") ?? "",
		/^5-hour limit; 80 of the period elapsed; 80% used; near or slightly ahead of the period pace$/,
	);
	await page.screen.findByText("Limit reached");
	await page.screen.findByText("Not started");
	await page.screen.findByText(/Thu/);
});

it("lists a place's providers; a place with none says so", async () => {
	const page = await componentPage({ as: "owner" });
	page.render(<QuotaList workspace={page.pi} />);
	await page.loaded();
	await page.screen.findByText("No model providers here yet.");
});

it("a card for a thing that isn't there holds nothing and says it's not available", async () => {
	const page = await componentPage({ as: "owner" });
	// A test's own id, cast here where it is made: no thing was made with it, so the server has nothing to let the
	// reader in on, and the hold is refused.
	const ghost = "00000000-0000-7000-8000-000000000000" as ProviderId;
	const anthropic = builtInKindOf("anthropic");
	assert.ok(anthropic, "the built-in Anthropic kind");
	page.render(
		<QuotaCard now={NOW} provider={{ thing: ghost, workspace: page.pi, kind: anthropic.name, name: "Ghost" }} />,
	);
	await page.loaded();
	await page.screen.findByText("Ghost");
	await page.screen.findByText("Not available.");
});
