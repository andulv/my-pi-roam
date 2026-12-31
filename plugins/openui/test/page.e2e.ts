import { it } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { DESKTOP, type OpenedPage, openPage, owner, PHONE } from "@earendil-works/pi-roam/v1/testing";
import { ASK, SHOW } from "../contract.ts";
import { summary } from "../guidance.ts";
import { plugins, setup } from "./session.ts";

function pressIn(browser: OpenedPage["browser"]) {
	return async (label: string) => {
		const found = `[...document.querySelectorAll('[data-openui] button')].find(el=>el.innerText.trim()===${JSON.stringify(label)})`;
		await browser.wait(`!!${found}`);
		await browser.wait(`(${found}.click(),true)`);
	};
}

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
