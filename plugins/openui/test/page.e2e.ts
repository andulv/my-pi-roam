import assert from "node:assert/strict";
import { it } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { DESKTOP, type OpenedPage, openPage, owner, PHONE } from "@earendil-works/pi-roam/v1/testing";
import { ASK, SHOW } from "../contract.ts";
import { chart } from "../guidance.ts";
import { plugins, project, setup, waitFor } from "./session.ts";

function pressIn(browser: OpenedPage["browser"]) {
	return async (label: string) => {
		const found = `[...document.querySelectorAll('[data-openui] button')].find(el=>el.innerText.trim()===${JSON.stringify(label)})`;
		await browser.wait(`!!${found}`);
		await browser.wait(`(${found}.click(),true)`);
	};
}

const summary = `root = Stack([time, Accordion([AccordionItem("why", "What changed?", [TextContent("Removed a second lookup.")])]), DraftPrompt("See traces", "Show me both traces.")])
${chart.replace("root =", "time =")}`;

const ui = `root = Wizard("Team setup", [about, preferences], "Send survey")
about = Step("About you", [Input("name", "Name", "Ada", true), Select("role", "Role", ["Developer", "Designer"], "Developer")])
preferences = Step("Work setup", [Slider("size", "Team size", 1, 20, 6), Switch("remote", "Remote", true), Checkboxes("areas", "Focus", ["Web", "Design", "Data"], ["Web"])])`;

it("displays a card, waits for the wizard, keeps Back edits and stages a draft", async () => {
	const page = await openPage({ plugins, as: owner, viewport: DESKTOP, ownServer: "OpenUI wizard" }, context);
	const browser = page.browser;
	const shot = async (name: string) => {
		if (process.env.PI_ROAM_SHOTS) await browser.screenshot(`${process.env.PI_ROAM_SHOTS}/${name}.png`);
	};
	const shows = (text: string) => browser.wait(`document.body.innerText.includes(${JSON.stringify(text)})`);
	const press = pressIn(browser);
	try {
		const { url, send } = await setup(page.server, [
			[SHOW, summary],
			[ASK, ui],
		]);
		await page.open(url);
		await send();
		await shows("About you");
		await shows("See traces");
		await browser.wait(`(document.querySelector("[data-openui] summary").click(),true)`);
		await shows("Removed a second lookup.");
		await shot("first");
		await browser.wait(
			`![...document.querySelectorAll('[data-openui] button')].some(el=>el.innerText.includes('Send survey'))`,
		);
		await press("Next");
		await shows("Team size");
		await browser.wait(`(document.querySelector('[data-openui] input[role="switch"]').click(),true)`);
		await shot("second");
		await press("Back");
		await shows("About you");
		await press("Next");
		await browser.wait(`document.querySelector('[data-openui] input[role="switch"]')?.checked===false`);
		await press("Send survey");
		await shows("Thanks for the input.");
		await browser.wait(`document.body.textContent.includes("remote: false")`);
		await press("See traces");
		await shows("Added to your draft");
		await shows("Show me both traces.");
		await shot("draft");
	} catch (e) {
		await shot("failure");
		throw e;
	} finally {
		await page.close(context);
	}
});

it("shows a compact phone question, validates it and lets the person cancel with a comment", async () => {
	const page = await openPage({ plugins, as: owner, viewport: PHONE, ownServer: "OpenUI mobile" }, context);
	const browser = page.browser;
	try {
		const { url, send } = await setup(page.server, [
			[
				ASK,
				`root = Questions([Question("target", "Which areas?", [QuestionOption("web", "Web", "Update the components", true),"API"], true, true),Question("checks", "Run checks?", ["Yes", "No"])],"Refactor scope","Continue")`,
			],
		]);
		await page.open(url);
		await send();
		const press = pressIn(browser);
		await press("Continue");
		await browser.wait('document.body.innerText.includes("Please complete this field")');
		await browser.wait(`document.querySelector('[data-openui] input[type=checkbox]').checked`);
		await browser.wait(`[...document.querySelectorAll('[data-openui]')].every(el=>el.scrollWidth<=el.clientWidth)`);
		await browser.wait(
			`(document.querySelector("[data-openui] textarea").focus(),document.activeElement.matches("[data-openui] textarea"))`,
		);
		await browser.call("Input.insertText", { text: "Not now" });
		await browser.wait(`document.querySelector("[data-openui] textarea").value==="Not now"`);
		if (process.env.PI_ROAM_SHOTS) await browser.screenshot(`${process.env.PI_ROAM_SHOTS}/phone.png`);
		await press("Cancel");
		await browser.wait('document.body.innerText.includes("Thanks for the input.")');
		await browser.wait(`document.body.textContent.includes("comment: Not now")`);
	} finally {
		await page.close(context);
	}
});

it("keeps concurrent questions and answers in their own chats when switching sessions", async () => {
	const page = await openPage({ plugins, as: owner, viewport: DESKTOP, ownServer: "OpenUI sessions" }, context);
	const { browser } = page;
	try {
		const add = await project(page.server);
		// Both chats have the same conversation number, form title and field ID.
		const chat = (name: string) =>
			add(name, [
				[ASK, `root = Form("Publish?", [Switch("confirm", "Publish ${name}", false)], "Confirm ${name}")`],
			]);
		const a = await chat("Alpha");
		const b = await chat("Beta");
		const select = async ({ session, name }: typeof a) => {
			// A response can reorder the rail between locating a row and pressing the mouse.
			const link = `[data-coding-rail] a[data-coding-row="${session}"]`;
			await browser.wait(`!!document.querySelector('${link}')`);
			await browser.evaluate(`document.querySelector('${link}').click()`);
			const card = `[data-coding-session="${session}"] [data-transcript] [data-openui]`;
			await browser.wait(`!!document.querySelector('${card} [role=switch]:enabled')`);
			assert.ok((await browser.text(card)).includes(`Publish ${name}`));
			assert.equal(await browser.evaluate(`document.querySelectorAll('[data-openui]').length`), 1);
		};
		const submit = async ({ session, name, client }: typeof a, value: boolean) => {
			await pressIn(browser)(`Confirm ${name}`);
			await client.root(async (ctx) => {
				const entries = await waitFor(session, ctx, "pi.tool-result");
				const result = entries.find((e) => e.kind === "pi.tool-result")?.model?.[0];
				assert.ok(result?.role === "toolResult");
				assert.equal(
					result.content[0].type === "text" && result.content[0].text,
					`Confirm ${name}\nconfirm: ${value}`,
				);
			}, context);
		};
		await page.open(a.url);
		await browser.wait(`!!document.querySelector('[data-coding-session="${a.session}"] [data-transcript]')`);
		await b.send();
		await b.client.root((ctx) => waitFor(b.session, ctx, "pi.things.request"), context);
		// The Inbox badge is global; the inline card isn't.
		await browser.wait(`!!document.querySelector('[data-coding-inbox-badge]')`);
		assert.equal(await browser.evaluate(`!!document.querySelector('[data-openui]')`), false);
		await a.send();
		await select(a);
		await select(b);
		await select(a);
		await select(b);
		await browser.click("[data-openui] [role=switch]");
		await browser.wait(`document.querySelector('[data-openui] [role=switch]').checked`);
		await submit(b, true);
		await select(a);
		await submit(a, false);
		assert.deepEqual(browser.errors, []);
	} finally {
		await page.close(context);
	}
});
