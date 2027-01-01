import assert from "node:assert/strict";
import { it } from "node:test";
import { BACKGROUND_CONTEXT as ctx, until, Workspace } from "@earendil-works/pi-roam/v1";
import {
	DESKTOP,
	openPage,
	owner,
	PHONE,
	TEST_MODEL_PROVIDER,
	thingsStore,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import { Calendar, Planner } from "../contract.ts";
import { add, blank } from "../model.ts";
import { stage } from "./stage.ts";

it("creates and searches local appointments by keyboard without registration plugins, on desktop and phone", async (t) => {
	const plugins = await stage(t);
	const page = await openPage({ plugins: [plugins[2]!, TEST_MODEL_PROVIDER], as: owner, viewport: DESKTOP }, ctx);
	const { browser, server } = page;
	const photo = async (name: string) => {
		if (process.env.PI_ROAM_SHOTS) await browser.screenshot(`${process.env.PI_ROAM_SHOTS}/${name}.png`);
	};
	try {
		const workspace = (await thingsStore(server.host, ctx)).pi;
		const client = await server.client(page.as, ctx);
		const place = client.hold(Workspace, { workspace }, ctx);
		await until(place.state, () => !!place.makeThing, within("make", ctx));
		const { thing } = await place.makeThing!({ kind: Calendar.name, name: "Studio", input: {} }, ctx);
		await page.open(`/w/${workspace}/t/${thing}?view=${Planner}`);
		const shows = (text: string) => browser.wait(`document.body.innerText.includes(${JSON.stringify(text)})`);
		const press = async (key: string) => {
			await browser.call("Input.dispatchKeyEvent", { type: "keyDown", key });
			await browser.call("Input.dispatchKeyEvent", { type: "keyUp", key });
		};
		const byTitle = (label: string) => `button[aria-label="${label}"]`;
		await shows("Connect account");
		await photo("empty");
		await browser.click(byTitle("New appointment"));
		await browser.type('input[name="title"]', "Design review");
		await browser.type('input[name="location"]', "Studio 3");
		await photo("new");
		await browser.click('form button[type="submit"]');
		await shows("Design review");
		const calendar = client.hold(Calendar.contract, { workspace, thing }, ctx);
		await until(calendar.state, () => !!calendar.save, within("ready", ctx));
		const day = (await browser.evaluate(`document.querySelector('input[aria-label="Go to date"]').value`)) as string;
		const zone = (await browser.evaluate(`Intl.DateTimeFormat().resolvedOptions().timeZone`)) as string;
		const { source } = await calendar.list!({ from: day, to: add(day, 1), zone, query: "" }, ctx);
		for (const [title, offset, time] of [
			["Team stand-up", 0, "10:00"],
			["Train to Aarhus", 0, "15:30"],
			["Planning", 1, "09:00"],
			["Lunch with Anna", 2, "12:00"],
			["Dentist", -7, "08:30"],
			["Project review", -4, "14:00"],
			["Conference", -12, ""],
			["Workshop", -17, "11:30"],
			["Board meeting", -9, "09:00"],
			["Quarterly review", -1, "09:00"],
			["Studio day", 5, ""],
		] as const) {
			const d = add(day, offset);
			const fields = blank(d, zone, time || "12:00");
			fields.title = title;
			if (!time) Object.assign(fields, { allDay: true, start: d, end: add(d, 2) });
			if (!offset && time === "10:00")
				Object.assign(fields, {
					start: `${add(day, -28)}T10:00`,
					end: `${add(day, -28)}T10:30`,
					repeat: "weekly",
					until: add(day, 28),
				});
			assert.equal((await calendar.save!({ source, id: "", revision: "", fields }, ctx)).error, "");
		}
		await shows("Train to Aarhus");
		await browser.call("Input.dispatchMouseEvent", { type: "mouseMoved", x: 1, y: 1 });
		await photo("month");
		await press("w");
		await shows("07:00");
		await photo("week");
		await press("d");
		await shows("15:30");
		await photo("day");
		await press("a");
		await shows("Lunch with Anna");
		await photo("agenda");
		await press("/");
		await browser.type('input[aria-label="Search calendar"]', "studio 3");
		await browser.wait(
			`document.body.innerText.includes('Design review')&&!document.body.innerText.includes('Lunch with Anna')`,
		);
		await browser.enter();
		await shows("Studio 3");
		await photo("details");
		await press("e");
		await shows("Edit appointment");
		await browser.type('input[name="title"]', " revised");
		await browser.escape();
		await shows("Discard unsaved changes?");
		await browser.evaluate(
			`Array.from(document.querySelectorAll('button')).find(b=>b.textContent==='Discard').click()`,
		);
		await browser.wait(`!document.querySelector('input[name="title"]')`);
		await browser.escape();
		await browser.wait(`!!document.querySelector('input[aria-label="Search calendar"]')`);
		await browser.escape();
		await browser.wait(`!document.querySelector('input[aria-label="Search calendar"]')`);
		await press("m");
		await browser.wait(`!!document.querySelector('[aria-current="date"]')`);
		await press("ArrowRight");
		await browser.wait(
			`document.querySelector('button[data-day="${add(day, 1)}"]').getAttribute('aria-pressed')==='true'`,
		);
		await press("ArrowLeft");
		await shows("Train to Aarhus");
		await browser.size(PHONE);
		await photo("phone");
		assert.equal(await browser.evaluate("document.documentElement.scrollWidth<=window.innerWidth"), true);
		await browser.click(byTitle("Calendar settings"));
		await shows("Export all");
		await photo("settings");
		assert.deepEqual(browser.errors, []);
	} finally {
		await page.close(ctx);
	}
});

it("offers local, Google and Outlook at creation and opens sign-in directly from Settings", async (t) => {
	const plugins = await stage(t);
	const page = await openPage({ plugins: [plugins[2]!, TEST_MODEL_PROVIDER], as: owner, viewport: DESKTOP }, ctx);
	const { browser, server } = page;
	const workspace = (await thingsStore(server.host, ctx)).pi;
	const photo = async (name: string) => {
		if (process.env.PI_ROAM_SHOTS) await browser.screenshot(`${process.env.PI_ROAM_SHOTS}/${name}.png`);
	};
	const shows = (text: string) => browser.wait(`document.body.innerText.includes(${JSON.stringify(text)})`);
	async function make(provider: "local" | "google" | "outlook") {
		await page.open(`/w/${workspace}/settings`);
		await browser.click("[data-things-new-here]");
		await browser.click(`[data-things-make="${Calendar.name}"]`);
		await browser.wait(`!!document.querySelector('[data-account-type="local"]')`);
		assert.equal(await browser.evaluate(`document.querySelectorAll('[data-account-type]').length`), 3);
		if (provider !== "local") await browser.click(`[data-account-type="${provider}"]`);
		if (provider === "google") {
			await shows("Sign in after creation");
			await photo("make");
		}
		await browser.click("[data-things-make-go]");
	}
	try {
		await make("google");
		await shows("Google application");
		await shows("Enable Google App Registrations");
		await photo("connect");
		assert.equal(await browser.evaluate(`!!document.querySelector('[data-open-calendar]')`), false);
		await browser.click("[data-local-instead]");
		await shows("Connect account");
		await browser.size(PHONE);
		await make("outlook");
		await shows("Microsoft sign-in email");
		await photo("connect-phone");
		const url = (await browser.evaluate("location.pathname")) as string;
		await page.open(url.replace(/\/settings$/, ""));
		await shows("Microsoft sign-in email");
		await browser.click("[data-local-instead]");
		await shows("Connect account");
		await browser.size(DESKTOP);
		await make("local");
		await browser.click("[data-open-calendar]");
		await shows("Connect account");
		assert.deepEqual(browser.errors, []);
	} catch (e) {
		console.log("Creation failed", browser.errors, await browser.evaluate(`document.body.innerText.slice(-1100)`));
		throw e;
	} finally {
		await page.close(ctx);
	}
});
