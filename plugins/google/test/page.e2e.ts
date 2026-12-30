// The Drive view in a real browser on a real Pi, with a stand-in for Google behind the server. Needs Chrome or Chromium
// (`CHROMIUM_BIN`). With PI_ROAM_SHOTS=<folder> it photographs each step.
import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, it } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import {
	DESKTOP,
	type OpenedPage,
	openPage,
	owner,
	PHONE,
	TEST_MODEL_PROVIDER,
} from "@earendil-works/pi-roam/v1/testing";
import { DriveView } from "../contract.ts";
import { FakeGoogle } from "./fake-google.ts";
import { personOn, ROOT } from "./pi.ts";

/** Google's public sample sheet, so that a photograph shows a real editor in the frame. */
const SAMPLE = "1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms";
let page: OpenedPage;
let google: FakeGoogle;
let ann: Awaited<ReturnType<typeof personOn>>;
beforeEach(async () => {
	google = new FakeGoogle();
	google.files.push({
		id: SAMPLE,
		title: "Class Data",
		mimeType: "application/vnd.google-apps.spreadsheet",
		parentId: "root",
	});
	google.start();
	page = await openPage(
		{
			plugins: [ROOT, TEST_MODEL_PROVIDER],
			as: owner,
			viewport: DESKTOP,
			allowWarnings: "the frame shows Google's own page, which logs what it likes",
			ownServer: "the stand-in for Google belongs to one case",
		},
		context,
	);
	ann = await personOn(page.server, google);
});
afterEach(async () => {
	await page.close(context);
	google.stop();
});

const SHOTS = process.env.PI_ROAM_SHOTS;
const shot = async (name: string) => {
	if (SHOTS) await page.browser.screenshot(`${SHOTS}/${name}.png`);
};
const js = (value: string) => JSON.stringify(value);
/** Waits for words in the page, and for a button of that name. */
const shows = (words: string) => page.browser.wait(`document.body.innerText.includes(${js(words)})`);
const button = (name: string) =>
	`[...document.querySelectorAll("button")].find((b) => (b.getAttribute("aria-label") ?? b.innerText).trim() === ${js(name)})`;
async function press(name: string) {
	await page.browser.wait(`!!${button(name)}`);
	await page.browser.wait(`(${button(name)}.setAttribute("data-press", ""), true)`);
	await page.browser.click("[data-press]");
	await page.browser.wait(`(document.querySelector("[data-press]")?.removeAttribute("data-press"), true)`);
}
const view = (thing: string) => page.open(`/w/${ann.pi}/t/${thing}?view=${DriveView}`);
const frame = (part: string) =>
	page.browser.wait(`document.querySelector("iframe")?.src.includes(${js(part)}) === true`);

it("leads from no client over the access to Google's page", async () => {
	const thing = await ann.account();
	await view(thing);
	await press("Set up Google sign-in");
	await shows("Not set up yet");
	await page.browser.click("details summary");
	await shot("1-setup");
	await page.browser.type("input[name=id]", "old.apps.googleusercontent.com");
	await page.browser.type("input[name=secret]", "s3cret");
	await press("Use this client");
	await shows("Set up with client old.apps.googleusercontent.com");
	await ann.setUp();
	await shows("Set up with client pi.apps.googleusercontent.com");
	await view(thing);
	await shows("Choose what you and your agents may use");
	const ticked = `[...document.querySelectorAll("input[type=checkbox]")].map((box) => box.checked).join()`;
	await page.browser.wait(`${ticked} === "true,true,true,true,false"`);
	await press("Continue to Google").catch(() => undefined);
	await shot("2-connect");
});

it("browses, opens a file in its editor, by its address too, and offers it to the message", async () => {
	const { thing } = await ann.connected(["drive", "docs", "sheets"]);
	await view(thing);
	await shows("Contracts");
	await press("Class Data");
	await frame(`https://docs.google.com/spreadsheets/d/${SAMPLE}/edit?authuser=ann%40example.com`);
	// The address carries the file, for a reload or a link.
	await page.browser.wait(`location.href.includes("spreadsheet") && location.href.includes("${SAMPLE}")`);
	await page.browser.reload();
	await frame(SAMPLE);
	await shows("Contracts");
	if (SHOTS) await new Promise((resolve) => setTimeout(resolve, 9000));
	await shot("3-sheet");
	await page.browser.type(
		`input[aria-label="Paste Google document URL or ID"]`,
		"https://drive.google.com/file/d/pdf0000000001/view",
	);
	await page.browser.enter();
	await frame("https://drive.google.com/file/d/pdf0000000001/preview");
	await page.browser.back();
	await frame(SAMPLE);
	await page.browser.size(PHONE);
	await press("File explorer");
	await shows("Contracts");
	await shot("4-phone");
});

it("creates a document in the selected folder and opens it", async () => {
	const { thing } = await ann.connected(["drive", "docs"]);
	await view(thing);
	await press("Contracts");
	await shows("Folder: Contracts");
	await shows("Lease.pdf");
	await press("New");
	await page.browser.type("form[aria-label='New in Google Drive'] input", "Rent 2027");
	await shot("5-new");
	await press("Create");
	await frame("/document/d/made");
	assert.equal(google.files.at(-1)?.parentId, "folder0000001");
	await shows("Rent 2027");
	await press("Google account");
	await shows("ann@example.com");
	await shot("6-account");
	await press("Disconnect");
	await shows("Pi forgets this sign-in");
});

it("says when Google ends the sign-in, and how to go on", async () => {
	const { thing } = await ann.connected();
	google.accepted.clear();
	google.revoked = true;
	await view(thing);
	await shows("Connect the account again");
	await shot("7-expired");
});

it("shows Google's question in the chat, and goes on with the choice pressed there", async () => {
	await ann.connected();
	const home = await ann.project(await mkdtemp(join(tmpdir(), "google-page-")));
	const code = `return await tools.catherder__google__account__share_file({ fileId: "pdf0000000001", emailAddress: "bo@example.com", role: "reader" })`;
	const session = await ann.sessionRunning(home, code, "Shared the lease with Bo.");
	await page.open(`/w/${ann.pi}/${home}/${session}?app=pi.coding.app`);
	await ann.write(session, "Share the lease with Bo.");
	await shows("Allow Pi to share this file?");
	await shows("Share with bo@example.com");
	await shot("8-approval");
	assert.equal(google.shared.length, 0);
	await press("Allow once");
	await shows("Shared the lease with Bo.");
	assert.equal(google.shared.length, 1);
	await page.browser.wait(`!${button("Allow once")}`);
});
