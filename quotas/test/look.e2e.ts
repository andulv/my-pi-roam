// Photographs the plugin where it draws, on the whole app as a person loads it (`openPage`): the coding rail's group
// with a provider's row, and the sheet a row opens. Not part of `npm test` (its name ends in `.e2e.ts`): run it by hand
// to look, with Chrome or Chromium (`CHROMIUM_BIN` names one it doesn't find by itself):
//
//   node --import @earendil-works/pi-roam/v1/testing/register --test test/look.e2e.ts
//
// The shots go to `/tmp/pi-roam-shots/` (`PI_ROAM_SHOTS` names another folder). Like the other tests, it runs the plugin
// from a copy (`plugin-copy.ts`).

import { it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import {
	DESKTOP,
	openPage,
	owner,
	TEST_MODEL_PROVIDER,
	testModelProvider,
	thingsStore,
} from "@earendil-works/pi-roam/v1/testing";
import { pluginCopy } from "./plugin-copy.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const SHOTS = process.env.PI_ROAM_SHOTS ?? "/tmp/pi-roam-shots";

it("photographs the rail's Quotas group and the sheet a row opens", async () => {
	const copy = await pluginCopy(ROOT);
	const page = await openPage(
		{ plugins: [copy.folder, TEST_MODEL_PROVIDER], as: (server, ctx) => owner(server, ctx), viewport: DESKTOP },
		context,
	);
	try {
		const pi = (await thingsStore(page.server.host, context)).pi;
		await testModelProvider(page.server, { workspace: pi, by: page.as, name: "Faux" }, context);
		await page.open(`/w/${pi}?app=pi.coding.app`);
		// `wait` takes an expression, true once the part is drawn.
		await page.browser.wait('document.querySelector("[data-quotas-section]") !== null');
		await page.browser.screenshot(`${SHOTS}/quotas-rail.png`);
		await page.browser.click("[data-quotas-section] button");
		await page.browser.wait('document.querySelector("[data-quotas-list]") !== null');
		await page.browser.screenshot(`${SHOTS}/quotas-sheet.png`);
	} finally {
		await page.close(context);
		await copy.remove();
	}
});
