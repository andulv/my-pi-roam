import assert from "node:assert/strict";
import { it } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import {
	DESKTOP,
	openPage,
	owner,
	TEST_MODEL_PROVIDER,
	testModelProvider,
	thingsStore,
} from "@earendil-works/pi-roam/v1/testing";

it("jumps from the end of a long conversation to the first message", async () => {
	const page = await openPage(
		{ plugins: [process.cwd(), TEST_MODEL_PROVIDER], as: (server, ctx) => owner(server, ctx), viewport: DESKTOP },
		context,
	);
	const b = page.browser;
	try {
		const pi = (await thingsStore(page.server.host, context)).pi;
		const count = 55;
		const status = "[data-session-status]";
		await testModelProvider(
			page.server,
			{ workspace: pi, by: page.as, script: Array.from({ length: count }, (_, i) => `## Answer ${i + 1}.`) },
			context,
		);
		await page.open(`/w/${pi}?app=pi.coding.app`);
		await b.wait('!!document.querySelector("[contenteditable=true]")');
		const trigger = 'section[data-transcript] button[aria-label="Table of contents"]';
		const sizes: number[] = [];
		for (let n = 1; n <= count; n++) {
			await b.type("[contenteditable=true]", `Question ${n}`);
			await b.enter();
			await b.wait(`document.body.innerText.includes('Answer ${n}.')`);
			if ([1, 8, 20].includes(n)) {
				await b.wait(`document.querySelector('${status}')?.textContent.includes('Turns ${n}')`);
				await b.click(trigger);
				await b.wait(`document.querySelectorAll('ol a').length === ${n}`);
				sizes.push(
					await b.evaluate<number>(`parseFloat(getComputedStyle(document.querySelector('ol a strong')).fontSize)`),
				);
				await b.escape();
				await b.wait(`!document.querySelector('ol a')`);
			}
		}

		await b.wait(`document.querySelector('${status}')?.textContent.includes('Turns ${count}')`);

		await b.wait(`document.querySelector('${status}')?.textContent.includes('↓ ${count}Tools')`);
		assert.match(await b.text(status), /Tokens ↑ [1-9].*% cached.*Messages ↑ 55 .*Compactions 0/);
		assert.ok(sizes[0] > sizes[1] && sizes[1] > sizes[2], `Expected decreasing title sizes: ${sizes}`);
		await b.wait(`!!document.querySelector('${trigger}')`);
		assert.ok(
			await b.evaluate(`(() => {
 const button = document.querySelector('${trigger}');
 const chat = button.closest('[data-transcript]').getBoundingClientRect();
 const rect = button.getBoundingClientRect();
 return rect.top >= chat.top && rect.top - chat.top < 16 && chat.right - rect.right < 24 && rect.right <= chat.right;
 })()`),
		);
		await b.click(trigger);
		await b.wait('!!document.querySelector("ol a")');
		await b.wait(`document.querySelectorAll('ol a').length === ${count}`);
		assert.match(await b.text("ol a"), /Question 1Answer 1\./);
		// Pi resolves workspace links to a canonical path. Compare the conversation and entry.
		const href = await b.evaluate<string>('document.querySelector("ol a").pathname');
		await b.click("ol a");
		await b.wait(`!document.querySelector('ol a') && document.body.innerText.includes('Answer 1.')`);
		assert.equal((await b.evaluate<string>("location.pathname")).split("/-/")[1], href.split("/-/")[1]);
		await b.click(trigger);
		await b.wait(`document.querySelectorAll('ol a').length === ${count}`);
		await b.escape();
		await b.wait(`!document.querySelector('ol a')`);
	} finally {
		await page.close(context);
	}
});
