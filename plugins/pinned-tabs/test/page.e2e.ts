// The whole page: what stays while the main area moves on is a matter of the Coding app's frame, its address and its
// sidebar together. It also shows that the marks this plugin finds its places by are still there.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { PHONE } from "@earendil-works/pi-roam/v1/testing";
import { chatField, inMain, main, onPage, pinned, row, shot, thing } from "./world.ts";

describe("pinned panes", () => {
	it("keep a chat beside another chat, a document and a new session, also after a reload", async () => {
		await onPage("a chat pinned", async ({ page, browser, beta, notes, url, pinnedTabs, press }) => {
			await page.open(url);
			await browser.click(`${inMain} [data-pane-tab="transcript"] [data-pin]`);
			// This page is the chat's own: it isn't drawn twice.
			await browser.wait(`!!document.querySelector('${inMain} [data-pin][aria-pressed="true"]')`);
			await pinnedTabs();
			await browser.click(row(beta));
			await browser.wait(`!!document.querySelector('${pinned} ${chatField}')`);
			await browser.wait(`!!document.querySelector('${inMain} ${chatField}')`);
			await pinnedTabs("Alpha");
			// The person went to Beta: words typed now are Beta's.
			await browser.wait(`!!document.activeElement?.closest('${inMain}')`);
			await browser.click(`${pinned} ${chatField}`);
			await browser.call("Input.insertText", { text: "Hi from the side" });
			await press("Enter");
			await browser.wait(`document.querySelector('${pinned}').innerText.includes("Hello.")`);
			assert.equal(await browser.evaluate(`document.querySelector('${main}').innerText.includes("Hello.")`), false);
			await shot(browser, "chat-beside-chat");
			await browser.click(thing(notes));
			await browser.wait(`document.querySelector('${main}').innerText.includes("This document is empty")`);
			await pinnedTabs("Alpha");
			await browser.click("[data-coding-rail-actions] :is(a, button)");
			await browser.wait(`document.querySelector('${main}').innerText.includes("What do you want to do?")`);
			await pinnedTabs("Alpha");
			await browser.reload();
			await browser.wait(`document.querySelector('${pinned}')?.innerText.includes("Hello.")`);
			await pinnedTabs("Alpha");
			// Back at the chat's own page it shows there alone.
			await page.open(url);
			await browser.wait(`document.querySelector('${inMain}')?.innerText.includes("Hello.")`);
			await pinnedTabs();
		});
	});

	it("leave content picked beside a pinned chat to the chat's own tabs, as a preview", async () => {
		await onPage("previews", async ({ page, browser, notes, plan, url, mainTabs, press }) => {
			await page.open(url);
			await browser.click(`${inMain} [data-pane-tab="transcript"] [data-pin]`);
			await browser.wait(`!!document.querySelector('${inMain} [data-pin][aria-pressed="true"]')`);
			// What only this page's document has shows that the chat never moved.
			await browser.evaluate(`document.querySelector('${inMain} ${chatField}').dataset.same = "yes"`);
			// Until the page knows the session's things a click is an ordinary one: here one that goes nowhere.
			await browser.wait(`(() => {
				let taken;
				const app = document.querySelector("[data-coding-app]").parentElement;
				app.addEventListener("click", (event) => { taken = event.defaultPrevented; event.preventDefault(); }, { once: true });
				document.querySelector('${thing(notes)}').click();
				return taken;
			})()`);
			await browser.wait(`!!document.querySelector('${inMain} [data-pane-tab="thing:${notes}"]')`);
			await browser.click(thing(plan));
			await browser.wait(`!!document.querySelector('${inMain} [data-pane-tab="thing:${plan}"]')`);
			await mainTabs("Chat", "Plan");
			assert.equal(await browser.evaluate(`document.querySelector('${inMain} ${chatField}').dataset.same`), "yes");
			// A click that asks for a new tab stays the browser's.
			const taken = await browser.evaluate(`(() => {
				let taken;
				addEventListener("click", (event) => { taken = event.defaultPrevented; event.preventDefault(); }, { once: true });
				document.querySelector('${thing(notes)}').dispatchEvent(
					new MouseEvent("click", { bubbles: true, cancelable: true, ctrlKey: true }));
				return taken;
			})()`);
			assert.equal(taken, false);
			// The key unpins the tab in use only where it is pinned: Plan isn't, so it pins.
			await press(";", "p");
			await browser.wait(`!!document.querySelector('${pinned} [data-pane-tab="thing:${plan}"]')`);
			await mainTabs("Chat");
		});
	});

	it("take a side view out of its session, and open what is picked in it in the main area", async () => {
		await onPage("side views", async ({ page, browser, alpha, beta, url, pinnedTabs, mainTabs, add }) => {
			await page.open(url);
			await add("Terminals");
			const terminals = `${inMain} [data-pane-tab^="side:pi.terminals"]`;
			await browser.click(`${terminals} [data-pin]`);
			await browser.wait(`!document.querySelector('${terminals}')`);
			await browser.wait(`document.querySelector('${pinned}')?.innerText.includes("Terminals · Alpha")`);
			assert.equal(await browser.evaluate(`document.querySelector('${pinned}').dataset.pinnedPanes`), "end");
			await add("Files");
			await browser.click(`${inMain} [data-pane-tab^="side:pi.files"] [data-pin]`);
			await browser.click(row(beta));
			await browser.wait(`location.pathname.includes("${beta}")`);
			await browser.wait(`document.querySelector('${pinned}').innerText.includes("plugin.json")`);
			await pinnedTabs("Terminals · Alpha", "Files · Alpha");
			await shot(browser, "side-views");
			await browser.wait(`(() => {
				const file = [...document.querySelectorAll('${pinned} [role=treeitem], ${pinned} button, ${pinned} a')]
					.find((each) => each.innerText.trim().startsWith("plugin.json"));
				file?.click();
				return !!file;
			})()`);
			await browser.wait(`location.pathname.includes("${alpha}")`);
			await browser.wait(
				`[...document.querySelectorAll('${inMain} [data-pane-tab]')].some((tab) => tab.innerText.includes("plugin.json"))`,
			);
			await mainTabs("Chat", "plugin.json");
			await pinnedTabs("Terminals · Alpha", "Files · Alpha");
		});
	});

	it("pin a page of its own from the title bar and never show it twice", async () => {
		await onPage("pages", async ({ page, browser, beta, notes, plan, url, pinnedTabs, press }) => {
			await page.open(url);
			await browser.wait(`!!document.querySelector('${inMain} ${chatField}')`);
			await browser.click(thing(notes));
			await browser.click("[data-title-bar-item] [data-pin]");
			await browser.wait(`!!document.querySelector('[data-title-bar-item] [data-pin][aria-pressed="true"]')`);
			await pinnedTabs();
			await browser.click(thing(plan));
			await browser.wait(`!!document.querySelector('[data-title-bar-item] [data-pin][aria-pressed="false"]')`);
			await browser.wait(`document.querySelector('${pinned}')?.innerText.includes("Notes")`);
			await browser.back();
			await browser.wait(`!document.querySelector('${pinned}')`);
			await browser.click(row(beta));
			await browser.wait(`document.querySelector('${pinned}')?.innerText.includes("Notes")`);
			// A click on it in the sidebar goes to its pane: Beta stays.
			await browser.click(thing(notes));
			await browser.wait(`!!document.activeElement?.closest('${pinned}')`);
			assert.ok(await browser.evaluate(`location.pathname.includes("${beta}")`));
			// Closing the tab unpins as the pushpin does.
			await browser.click(`${pinned} [data-pane-close]`);
			await browser.wait(`!document.querySelector('${pinned}')`);
			await browser.wait(`!!document.querySelector('${inMain} [data-pin][aria-pressed="false"]')`);
			await press(";", "p");
			await browser.wait(`!!document.querySelector('${inMain} [data-pin][aria-pressed="true"]')`);
			await press(";", "p");
			await browser.wait(`!!document.querySelector('${inMain} [data-pin][aria-pressed="false"]')`);
		});
	});

	it("are pinned and unpinned from a sidebar row, resized, and put on the other side", async () => {
		await onPage("the row menu", async ({ page, browser, beta, url, pinnedTabs, rowMenu }) => {
			await page.open(url);
			await browser.wait(`!!document.querySelector('${inMain} ${chatField}')`);
			await rowMenu(beta, "Keep in view");
			await browser.wait(`!!document.querySelector('${pinned} ${chatField}')`);
			await pinnedTabs("Beta");
			const before = await browser.box(pinned);
			await browser.drag("[data-pinned-edge]", before.x + before.width - 200, 400);
			await browser.wait(
				`document.querySelector('${pinned}').getBoundingClientRect().width < ${before.width - 150}`,
			);
			await browser.click("[data-pinned-swap]");
			await browser.wait(`document.querySelector('${pinned}').dataset.pinnedPanes === "end"`);
			const beside = await browser.box(main);
			assert.ok((await browser.box(pinned)).x >= beside.x + beside.width);
			await rowMenu(beta, "Stop keeping in view");
			await browser.wait(`!document.querySelector('${pinned}')`);
		});
	});

	it("are left out on a phone", async () => {
		await onPage(
			"a phone",
			async ({ page, browser, url }) => {
				await page.open(url);
				await browser.wait(`!!document.querySelector('${chatField}')`);
				assert.equal(await browser.evaluate(`document.querySelectorAll('[data-pin], ${pinned}').length`), 0);
			},
			PHONE,
		);
	});
});
