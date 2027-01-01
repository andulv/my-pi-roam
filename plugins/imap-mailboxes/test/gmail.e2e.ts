// Real browser, Pi, optional Google backend and mailbox. No Google page or external IMAP connection.
import assert from "node:assert/strict";
import { it } from "node:test";
import { fileURLToPath } from "node:url";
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
import { Registration } from "catherder-google-auth/contract";
import { Mailbox, Reader } from "../contract.ts";
import { stage } from "./plugins.ts";

it("offers Google sign-in or an app password in a real Pi, then reads the local fixture", async (t) => {
	const { mail, auth } = await stage(t);
	const old = process.env.ROAM_MAIL_MBSYNC;
	process.env.ROAM_MAIL_MBSYNC = fileURLToPath(new URL("./fixture-gmail.sh", import.meta.url));
	t.after(() => {
		if (old === undefined) delete process.env.ROAM_MAIL_MBSYNC;
		else process.env.ROAM_MAIL_MBSYNC = old;
	});
	const page = await openPage({ plugins: [mail, auth, TEST_MODEL_PROVIDER], as: owner, viewport: DESKTOP }, ctx);
	try {
		const { browser, server } = page;
		const workspace = (await thingsStore(server.host, ctx)).pi;
		const client = await server.client(page.as, ctx);
		const place = client.hold(Workspace, { workspace }, ctx);
		await until(place.state, () => !!place.makeThing, within("make", ctx));
		const { thing } = await place.makeThing!({ kind: Mailbox.name, name: "Mail", input: {} }, ctx);
		const registration = await place.makeThing!({ kind: Registration.name, name: "Google – Users", input: {} }, ctx);
		const app = client.hold(Registration.contract, { workspace, thing: registration.thing }, ctx);
		await until(app.state, () => !!app.setClient, within("registration", ctx));
		const file = Buffer.from(
			JSON.stringify({
				web: {
					client_id: "test.apps.googleusercontent.com",
					client_secret: "fixture",
					redirect_uris: [`${page.origin}/x/pi.auth/callback`],
				},
			}),
		);
		assert.equal((await app.setClient!({ file, agentMarked: false }, ctx)).error, "");
		await browser.call("Network.enable", {});
		await browser.call("Network.setBlockedURLs", { urls: ["*://*.google.com/*", "*://*.googleapis.com/*"] });
		await page.open(`/w/${workspace}/t/${thing}?view=${Reader}`);
		const shows = (text: string) => browser.wait(`document.body.innerText.includes(${JSON.stringify(text)})`);
		const text = () => browser.evaluate<string>("document.body.innerText");
		const photo = async (name: string) => {
			if (process.env.PI_ROAM_SHOTS) await browser.screenshot(`${process.env.PI_ROAM_SHOTS}/${name}.png`);
		};
		await shows("Connect a mailbox");
		await browser.evaluate(
			`(()=>{const field=document.querySelector('option[value=gmail]').parentElement;field.value='gmail';field.dispatchEvent(new Event('change',{bubbles:true}));})()`,
		);
		await shows("Sign in with Google");
		assert.match(await text(), /register the app in Google Cloud Console/);
		assert.equal(
			await browser.evaluate(
				`document.querySelector('select:has(option[value="${registration.thing}"])')?.selectedOptions[0]?.text`,
			),
			"Google – Users",
		);
		assert.doesNotMatch(await text(), /Sign in with Microsoft|Create registration|Refresh registrations/);
		assert.equal(await browser.evaluate(`!!document.querySelector('input[type=email],input[type=password]')`), false);
		await photo("gmail-registered");
		await browser.size(PHONE);
		await browser.click("label:has(input[type=radio]:not(:checked))");
		await shows("2-Step Verification");
		await browser.wait(`!!document.querySelector('a[href="https://myaccount.google.com/apppasswords"]')`);
		await photo("gmail-password-phone");
		await browser.type("input[name=user]", "ann@gmail.com");
		await browser.type("input[name=password]", "abcd efgh ijkl mnop");
		await browser.click("form button[type=submit]");
		await shows("Gmail test");
		await browser.wait(`document.querySelector('[data-pane-chips]')?.offsetHeight === 0`);
		await browser.click("button[aria-label=Settings][title=Settings]");
		await shows("Agent drafting");
		assert.doesNotMatch(
			await text(),
			/Mail is copied|Enable organizing|Enable agent drafting|Save changes|Gmail address|Draft sync/,
		);
		assert.match(await text(), /Connection[\s\S]*Sending[\s\S]*Organizing[\s\S]*Agent drafting/);
		const connection = "details:has(input[name=password]) > summary";
		const organizing = "details:has(form input[type=checkbox]) > summary";
		await photo("settings-phone");
		await browser.click(connection);
		await shows("Gmail · Google app password");
		assert.doesNotMatch(await text(), /Sign in with Google/);
		await browser.click(connection);
		await browser.evaluate(`document.querySelector('${organizing}').focus()`);
		await browser.enter();
		await shows("Enable organizing");
		await photo("organizing-phone");
		assert.equal(await browser.evaluate(`document.querySelector('form input[type=checkbox]').checked`), false);
		assert.equal(await browser.evaluate(`document.querySelector('input[name=password]').value`), "");
		await browser.click("form input[type=checkbox]");
		await browser.click("form:has(input[type=checkbox]) button[type=submit]");
		await shows("Gmail test");
		await browser.size(DESKTOP);
		// Stock standalone Thing: the tab band appears only when a second pane exists.
		const mail = '[data-pane-tab="mail"] [role=tab]';
		const first = '[data-pane-tab]:has([aria-label="Close Gmail test"]) [role=tab]';
		const second = '[data-pane-tab]:has([aria-label="Close Second letter"]) [role=tab]';
		await browser.wait(`document.querySelector('${mail}')?.offsetHeight === 0`);
		await browser.click('button[title$="— Gmail test"]');
		await shows("Hello");
		await browser.click('button[aria-label="Open in new tab"]');
		await browser.wait(`document.querySelector('${first}')?.offsetHeight > 0`);
		const body = await browser.box("[data-pane-body]");
		await browser.drag(first, body.x + body.width - 12, body.y + body.height / 2);
		await browser.wait(`document.querySelectorAll('[data-pane-group]').length === 2`);
		// Double-click another row: both readers share the other group and the list stays usable.
		// Wait for the narrow pane to collapse its sidebar before measuring the row.
		await browser.wait(`!!document.querySelector('[data-docked="false"] [data-mode="split"]')`);
		const row = await browser.box('button[title$="— Second letter"]');
		for (const clickCount of [1, 2]) {
			for (const type of ["mousePressed", "mouseReleased"]) {
				await browser.call("Input.dispatchMouseEvent", {
					type,
					x: row.x + row.width / 2,
					y: row.y + row.height / 2,
					button: "left",
					clickCount,
				});
			}
		}
		await browser.wait(`document.querySelector('${second}')?.offsetHeight > 0`);
		const together = `document.querySelector('${second}')?.closest('[data-pane-group]')?.querySelector('${first}') != null`;
		assert.equal(await browser.evaluate(together), true);
		await browser.click('button[title$="— Gmail test"]');
		await shows("Hello");
		await shows("Greetings");
		const left = await browser.box(mail);
		await browser.drag(second, left.x + left.width / 2, left.y + left.height / 2);
		await browser.wait(`!(${together})`);
		await shows("Hello");
		await shows("Greetings");
		await photo("mail-side-by-side");
		const right = await browser.box(first);
		await browser.drag(second, right.x + right.width / 2, right.y + right.height / 2);
		await browser.wait(together);
		await photo("mail-regrouped");
		await browser.click(first);
		await browser.click('[aria-label="Close Gmail test"]');
		await browser.click('[aria-label="Close Second letter"]');
		await browser.wait(`document.querySelector('${mail}')?.offsetHeight === 0`);
		await browser.click("button[aria-label=Settings][title=Settings]");
		await shows("Agent drafting");
		await browser.wait(`document.querySelector('${organizing}').innerText.includes('On')`);
		await photo("settings");
		await browser.click(organizing);
		await shows("Enable organizing");
		await photo("organizing");
		assert.equal(await browser.evaluate(`document.querySelector('form input[type=checkbox]').checked`), true);
		// A remount resumes reading. A browser reload keeps only display preferences.
		await browser.click('button[aria-label="Back to mail"]');
		await shows("Hello");
		const threads = '[aria-label="Group by"] button:last-child';
		const list = 'button[aria-label="List only"]';
		await browser.click(threads);
		await browser.click(list);
		await browser.type('input[type=search][aria-label="Notmuch search"]', "subject:second");
		await browser.enter();
		await browser.wait(
			`!document.querySelector('button[title$="— Gmail test"]') && !!document.querySelector('button[title$="— Second letter"]')`,
		);
		await browser.click('button[title$="— Second letter"]');
		await shows("Greetings");
		await browser.reload();
		await shows("Gmail test");
		for (const selector of [threads, list])
			assert.equal(await browser.evaluate(`document.querySelector('${selector}').ariaPressed`), "true");
		assert.equal(await browser.evaluate(`document.querySelector('[aria-label="Notmuch search"]').value`), "");
		assert.equal(
			await browser.evaluate(`!!document.querySelector('button[aria-label="Reader only"]').disabled`),
			true,
		);
	} finally {
		await page.close(ctx);
	}
});
