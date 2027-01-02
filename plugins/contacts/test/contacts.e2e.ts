import assert from "node:assert/strict";
import { it } from "node:test";
import { BACKGROUND_CONTEXT as ctx, until, Workspace } from "@earendil-works/pi-roam/v1";
import {
	DESKTOP,
	type OpenedPage,
	openPage,
	owner,
	PHONE,
	TEST_MODEL_PROVIDER,
	thingsStore,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import { Book, Contacts } from "../contract.ts";
import { open } from "../database.ts";
import { type Preset, presets } from "../dav-presets.ts";
import { fixture, login } from "./dav-fixture.ts";
import { stage } from "./stage.ts";

it("creates and searches local contacts by keyboard without registration plugins, on desktop and phone", async (t) => {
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
		const { thing } = await place.makeThing!({ kind: Book.name, name: "People", input: {} }, ctx);
		await page.open(`/w/${workspace}/t/${thing}?view=${Contacts}`);
		const shows = (text: string) => browser.wait(`document.body.innerText.includes(${JSON.stringify(text)})`);
		const press = async (key: string) => {
			await browser.call("Input.dispatchKeyEvent", { type: "keyDown", key });
			await browser.call("Input.dispatchKeyEvent", { type: "keyUp", key });
		};
		const search = 'input[aria-label="Search contacts"]';
		await shows("No contacts yet");
		await photo("empty");
		await browser.click('button[aria-label="New contact"]');
		await browser.type('input[name="given"]', "Anna");
		await browser.type('input[name="family"]', "Sørensen");
		await browser.type('input[aria-label="Email"]', "anna@example.org");
		await browser.type('input[aria-label="Phone"]', "+45 55 44 33 22");
		await browser.type('input[name="company"]', "Fjord Design");
		await browser.type('input[placeholder="Family, Work"]', "Design, Work");
		await photo("new");
		await browser.click("form button[type=submit]");
		await shows("Anna Sørensen");
		const book = client.hold(Book.contract, { workspace, thing }, ctx);
		await until(book.state, () => !!book.importCards, within("added", ctx));
		const { source } = await book.list!({ query: "", filter: "all", group: "", sort: "given", offset: 0 }, ctx);
		const content = ["Clara Dale", "Emil Berg", "Nadia Ali", "John Walker", "Sofia Hansen"]
			.map(
				(n) =>
					`BEGIN:VCARD\r\nVERSION:4.0\r\nFN:${n}\r\nEMAIL:${n.split(" ")[0]?.toLowerCase()}@example.org\r\nEND:VCARD\r\n`,
			)
			.join("");
		assert.equal((await book.importCards!({ source, content }, ctx)).error, "");
		await shows("6 contacts");
		await photo("book");
		await press("f");
		await browser.wait(
			`document.querySelector('button[aria-label="Favorite"]')?.getAttribute('aria-pressed') === 'true'`,
		);
		await browser.type(search, "clara");
		await shows("1–1 of 1");
		await browser.enter();
		await shows("Clara Dale");
		await browser.escape();
		await press("e");
		await shows("Edit contact");
		await browser.type('input[name="company"]', "Example");
		await browser.escape();
		await shows("Discard unsaved changes?");

		await browser.evaluate(
			`Array.from(document.querySelectorAll('button')).find(b=>b.textContent==='Discard').click()`,
		);
		await browser.wait(`!document.querySelector('input[name="given"]')`);
		await browser.click(search);
		await browser.escape();
		await shows("1–6 of 6");
		await browser.size(PHONE);
		await photo("phone");
		await browser.click("button[aria-pressed=true]:has(strong)");
		await shows("anna@example.org");
		await photo("phone-card");
		assert.equal(await browser.evaluate("document.documentElement.scrollWidth<=window.innerWidth"), true);
		await browser.click('button[aria-label="Settings"][title="Address book settings"]');
		await shows("Export all");
		await photo("settings");
		assert.doesNotMatch(
			await browser.evaluate<string>("document.body.innerText"),
			/Connect an account|Update credentials|Convert to local/,
		);
		assert.deepEqual(browser.errors, []);
	} finally {
		await page.close(ctx);
	}
});

const source = "[data-account-type]";
const activeSource = `document.querySelector('${source}[aria-current="true"]')?.dataset.accountType`;
const user = 'input[name="user"]';
const password = 'input[name="password"][type="password"]';
const server = 'input[name="server"][type="url"]';
const submit = 'form:has(input[name="password"]) button[type="submit"]';
const gear = 'button[title="Address book settings"]';
const make = "[data-things-make-go]";
const choosePreset = (value: Preset) => `(() => {
 const select = document.querySelector('select[name="preset"]');
 select.value = '${value}';
	select.dispatchEvent(new Event('change', { bubbles: true }));
})()`;
const chooseBook = (label: string) => `(() => {
	const el = document.querySelector('select[name="book"]');
	el.value = Array.from(el.options).find(o => o.text.startsWith(${JSON.stringify(label)})).value;
	el.dispatchEvent(new Event('change', { bubbles: true }));
})()`;

function controls(page: OpenedPage) {
	const { browser } = page;
	const shows = (text: string) => browser.wait(`document.body.innerText.includes(${JSON.stringify(text)})`);
	const ready = (yes: boolean) => browser.wait(`document.querySelector('${make}')?.disabled === ${!yes}`);
	const click = (label: string) =>
		browser.evaluate(
			`Array.from(document.querySelectorAll('button')).find(b=>b.textContent.trim()===${JSON.stringify(label)}).click()`,
		);
	const absent = async (selector: string) =>
		assert.equal(await browser.evaluate(`!!document.querySelector('${selector}')`), false, selector);
	const photo = async (name: string) => {
		if (process.env.PI_ROAM_SHOTS) await browser.screenshot(`${process.env.PI_ROAM_SHOTS}/${name}.png`);
	};
	const start = async () => {
		const workspace = (await thingsStore(page.server.host, ctx)).pi;
		await page.open(`/w/${workspace}/settings`);
		await browser.click("[data-things-new-here]");
		await browser.click(`[data-things-make="${Book.name}"]`);
		await ready(true);
		assert.equal(await browser.evaluate(activeSource), "local");
	};
	const finish = async () => {
		await ready(true);
		await absent(submit);
		await browser.click(make);
		await browser.click("[data-open-contacts]");
		await browser.wait(`!!document.querySelector('${gear}')`);
		await absent(source);
	};
	return { shows, ready, click, absent, photo, start, finish };
}

it("chooses a source once in Make and never offers a connection on a local book", async (t) => {
	const plugins = await stage(t);
	const page = await openPage({ plugins: [plugins[2]!, TEST_MODEL_PROVIDER], as: owner, viewport: DESKTOP }, ctx);
	const { browser } = page;
	const { shows, ready, absent, photo, start, finish } = controls(page);
	try {
		await start();
		await absent('select[name="provider"]');
		assert.deepEqual(
			await browser.evaluate(`Array.from(document.querySelectorAll('${source}'),row=>row.dataset.accountType)`),
			["local", "google", "outlook", "carddav"],
		);
		await shows("Store on this Pi");
		await shows("Sync your saved Google contacts");
		await shows("default contacts folder");
		await shows("Domeneshop, iCloud, Nextcloud, Fastmail");
		await photo("make");
		await browser.evaluate(`document.querySelector('[data-account-type="google"]').focus()`);
		await browser.enter();
		await shows("Google application");
		await shows("Enable Google App Registrations");
		await ready(false);
		await photo("connect");
		await browser.click('[data-account-type="outlook"]');
		await shows("Microsoft sign-in email");
		await browser.type('input[placeholder="you@outlook.com"]', "fixture@example.org");
		await shows("Sign in with Microsoft");
		await ready(false);
		await browser.click('[data-account-type="carddav"]');
		await ready(false);
		await shows("Preset (optional)");
		await shows("Server URL");
		await shows("Username");
		await shows("Password");
		const value = async (field: string) => browser.evaluate(`document.querySelector('${field}').value`);
		const preset = 'select[name="preset"]';
		const form = `document.querySelector('${password}').form`;
		assert.equal(await browser.evaluate(activeSource), "carddav");
		assert.equal(await value(preset), "");
		assert.equal(await value(server), "");
		assert.deepEqual(await browser.evaluate(`Array.from(document.querySelector('${preset}').options,o=>o.value)`), [
			"",
			...Object.keys(presets),
		]);
		assert.equal(await browser.evaluate(`${form}.checkValidity()`), false);
		await photo("dav");
		for (const key of Object.keys(presets) as Preset[]) {
			await browser.evaluate(choosePreset(key));
			await shows(presets[key].hint);
			assert.equal(await value(server), presets[key].server);
			assert.equal(await value(user), "");
			assert.equal(await value(password), "");
			assert.equal(await browser.evaluate(`document.querySelector('${server}').readOnly`), false);
			assert.deepEqual(await browser.evaluate(`Array.from(${form}.querySelectorAll('input'),e=>e.name)`), [
				"server",
				"user",
				"password",
			]);
			if (key === "domeneshop") await photo("preset");
			if (!presets[key].server) await browser.type(server, "https://cloud.example.org");
			await browser.type(user, "mocklogin");
			await browser.type(password, "not-a-password");
			assert.equal(await browser.evaluate(`${form}.checkValidity()`), true);
		}
		await browser.evaluate(choosePreset("fastmail"));
		await shows(presets.fastmail.hint);
		await browser.type(password, "not-a-password");
		await browser.type(server, "directory/");
		assert.equal(await value(password), "");
		assert.equal(await value(preset), "");
		assert.equal(await value(server), `${presets.fastmail.server}directory/`);
		await browser.evaluate(choosePreset("nextcloud"));
		await shows(presets.nextcloud.hint);
		await browser.type(server, "http://example.org/");
		assert.equal(await browser.evaluate(`${form}.checkValidity()`), false);
		await browser.type(password, "not-a-password");
		await browser.click('[data-account-type="outlook"]');
		await shows("Microsoft sign-in email");
		await browser.click('[data-account-type="carddav"]');
		await shows("Server URL");
		assert.equal(await browser.evaluate(`document.querySelector('${password}').value`), "");
		await browser.click('[data-account-type="local"]');
		await absent(password);
		await finish();
		await shows("No contacts yet");
		assert.doesNotMatch(await browser.evaluate<string>("document.body.innerText"), /Connect an account/);
		await browser.click(gear);
		await shows("Import vCard");
		await shows("Export all");
		await absent(source);
		assert.doesNotMatch(
			await browser.evaluate<string>("document.body.innerText"),
			/Connect an account|Update credentials|Convert to local/,
		);
		assert.deepEqual(browser.errors, []);
	} catch (e) {
		console.log("Creation failed", browser.errors, await browser.evaluate(`document.body.innerText.slice(-1100)`));
		throw e;
	} finally {
		await page.close(ctx);
	}
});

it("tests and selects a mock CardDAV book before Make, updates credentials and converts the synced copy to local", async (t) => {
	const plugins = await stage(t);
	const page = await openPage({ plugins: [plugins[2]!, TEST_MODEL_PROVIDER], as: owner, viewport: DESKTOP }, ctx);
	const { browser } = page;
	const { start, shows, ready, absent, click, finish, photo } = controls(page);
	try {
		const { calls, config, seed, cards } = fixture(t);
		await start();
		await browser.click('[data-account-type="carddav"]');
		await shows("Test connection");
		const discover = async () => {
			await browser.evaluate(choosePreset("domeneshop"));
			await shows(presets.domeneshop.hint);
			await browser.type(user, login.user);
			await browser.type(password, login.password);
			await ready(false);
			await browser.click(submit);
			await shows("Found 2 address books");
			await ready(false);
			await absent(submit);
			assert.equal(await browser.evaluate(`document.querySelector('${password}').value`), "");
		};
		await discover();
		await browser.evaluate(chooseBook("Personal"));
		await ready(true);
		await browser.type(server, "other/");
		await shows("Test connection");
		await ready(false);
		await absent('select[name="book"]');
		await discover();
		await browser.evaluate(chooseBook("Team"));
		await shows("Read-only. You can sync");
		await ready(true);
		await browser.evaluate(chooseBook("Personal"));
		await shows("Changes and deletions");
		await browser.click('[data-account-type="carddav"]');
		await ready(true);
		await photo("create");
		assert.ok(calls.length > 0 && calls.every((c) => c.startsWith("PROPFIND")));
		await finish();
		await shows("Astrid");
		await shows("Bjørn");

		await browser.click(gear);
		await shows("Update credentials");
		await shows("Personal");
		await absent(source);
		await absent(password);
		await click("Update credentials");
		await shows("Save credentials");
		await shows(presets.domeneshop.server);
		await shows(login.user);
		await absent('select[name="preset"]');
		await absent('select[name="book"]');
		await absent(server);
		await absent(user);
		await absent(source);
		assert.equal(await browser.evaluate(`document.querySelector('${password}').value`), "");
		config.password = "rotated-fixture-password";
		await browser.type(password, config.password);
		await browser.click(submit);
		await shows("Astrid");
		seed("one", "Ella");
		await browser.click('button[aria-label="Sync contacts"]');
		await shows("Ella");
		await browser.evaluate(
			`Array.from(document.querySelectorAll('button')).find(b=>b.textContent.includes('Ella')).click()`,
		);
		await browser.click('button[title="Edit (E)"]');
		await browser.type('input[name="company"]', "New company");
		await browser.type('input[placeholder="Family, Work"]', "Design");
		await browser.click('form input[type="checkbox"]');
		seed("one", "External");
		await browser.click('button[title="Save (Ctrl/⌘ Enter)"]');
		await shows("Save as new contact");
		assert.equal(cards.size, 2);
		assert.equal(await browser.evaluate(`document.querySelector('input[name="company"]').value`), "New company");
		await browser.click("[data-save-copy]");
		await shows("3 contacts");
		assert.equal(cards.size, 3);
		assert.match(cards.get("/books/people/one.vcf")!.data, /FN:External/);

		const before = [...cards.entries()];
		const count = calls.length;
		await browser.click(gear);
		await shows("Convert to local…");
		await click("Convert to local…");
		await shows("This cannot be undone");
		await photo("convert");
		await click("Cancel");
		await browser.wait(`!document.body.innerText.includes("This cannot be undone")`);
		await click("Convert to local…");
		await shows("This cannot be undone");
		await click("Convert to local");
		await shows("Local · 3 contacts");
		await absent('button[aria-label="Sync contacts"]');
		await browser.evaluate(
			`Array.from(document.querySelectorAll('button')).find(b=>b.textContent.includes('New company')).click()`,
		);
		await shows("Design");
		await browser.wait(`!!document.querySelector('button[aria-label="Favorite"][aria-pressed="true"]')`);
		await browser.click(gear);
		await shows("Import vCard");
		await absent(source);
		assert.doesNotMatch(
			await browser.evaluate<string>("document.body.innerText"),
			/Update credentials|Convert to local/,
		);
		assert.equal(calls.length, count);
		assert.deepEqual([...cards.entries()], before);
		assert.deepEqual(browser.errors, []);
	} finally {
		await page.close(ctx);
	}
});

it("uses one CardDAV result directly in Make on a phone, without a preset or a second submit button", async (t) => {
	const plugins = await stage(t);
	const page = await openPage({ plugins: [plugins[2]!, TEST_MODEL_PROVIDER], as: owner, viewport: PHONE }, ctx);
	const { browser } = page;
	const { start, shows, ready, absent, finish, photo, click } = controls(page);
	try {
		const { config, calls } = fixture(t);
		config.origin = "https://dav.example.org:8443";
		config.base = "/directory/";
		config.single = true;
		const url = `${config.origin}${config.base}`;
		await start();
		await browser.click('[data-account-type="carddav"]');
		await shows("Server URL");
		await browser.type(server, url);
		await photo("carddav");
		await browser.type(user, login.user);
		await browser.type(password, "wrong-fixture-password");
		await browser.enter();
		await shows("Enter the password again");
		await ready(false);
		await browser.type(password, login.password);
		await browser.enter();
		await shows("Address book: Personal");
		await absent('select[name="book"]');
		assert.equal(calls[0], "PROPFIND /directory/");
		const form = `document.querySelector('${password}').form`;
		assert.equal(await browser.evaluate(`${form}.scrollWidth <= ${form}.clientWidth`), true);
		assert.equal(await browser.evaluate("document.documentElement.scrollWidth<=window.innerWidth"), true);
		await photo("dav-phone");
		// A broken first download must leave the form open with the server and username intact.
		config.partial = true;
		await ready(true);
		await browser.click(make);
		await shows("No book was created");
		await ready(false);
		await shows("Test connection");
		assert.equal(await browser.evaluate(`document.querySelector('${server}').value`), url);
		assert.equal(await browser.evaluate(`document.querySelector('${user}').value`), login.user);
		config.partial = false;
		await browser.type(password, login.password);
		await browser.enter();
		await shows("Address book: Personal");
		await finish();
		await shows("Astrid");
		await browser.click(gear);
		await shows("Update credentials");
		await click("Update credentials");
		await shows("Save credentials");
		await shows(url);
		await absent('select[name="preset"]');
		await absent(server);
		await absent(user);
		assert.deepEqual(browser.errors, []);
	} finally {
		await page.close(ctx);
	}
});

it("only completes the original source on a pending legacy book", async (t) => {
	const plugins = await stage(t);
	const page = await openPage({ plugins: [plugins[2]!, TEST_MODEL_PROVIDER], as: owner, viewport: DESKTOP }, ctx);
	const { browser } = page;
	const { shows, absent } = controls(page);
	try {
		const workspace = (await thingsStore(page.server.host, ctx)).pi;
		const client = await page.server.client(page.as, ctx);
		const place = client.hold(Workspace, { workspace }, ctx);
		await until(place.state, () => !!place.makeThing, within("make", ctx));
		const { thing } = await place.makeThing!({ kind: Book.name, name: "Directory", input: {} }, ctx);
		const db = open(page.server.dataDir, thing);
		db.prepare("carddav");
		db.close();
		fixture(t);
		await page.open(`/w/${workspace}/t/${thing}/settings`);
		await shows("Test connection");
		await absent(source);
		await absent("[data-local-instead]");
		await page.open(`/w/${workspace}/t/${thing}?view=${Contacts}`);
		await shows("Test connection");
		await absent(source);
		await absent("[data-local-instead]");
		await browser.evaluate(choosePreset("domeneshop"));
		await browser.type(user, login.user);
		await browser.type(password, login.password);
		await browser.click(submit);
		await shows("Found 2 address books");
		assert.ok(await browser.evaluate(`document.querySelector('${submit}').disabled`));
		await browser.evaluate(chooseBook("Personal"));
		await browser.click(submit);
		await shows("Astrid");
		assert.deepEqual(browser.errors, []);
	} finally {
		await page.close(ctx);
	}
});
