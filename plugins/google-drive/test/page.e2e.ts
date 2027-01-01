// The Drive view in a real browser on a real Pi, with a stand-in for Google behind the server. Needs Chrome or Chromium
// (`CHROMIUM_BIN`). With PI_ROAM_SHOTS=<folder> it photographs each step.
import assert from "node:assert/strict";
import { mkdtemp, writeFile } from "node:fs/promises";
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
import { CLIENT, FakeGoogle, ROOT as MY_DRIVE, viewClient } from "./fake-google.ts";
import { AUTH, personOn, ROOT } from "./pi.ts";

// Only the iframe's address matters. Never load a real editor or sign-in page.
const SAMPLE = "sample0000001";
const NATIVE = "application/vnd.google-apps.";
const LONG = "So you are another pro than the one I have access to in the API, which seems slower to me than Flash";
const BAR = `input[aria-label="Paste Google document URL or ID"]`;
let page: OpenedPage;
let google: FakeGoogle;
let ann: Awaited<ReturnType<typeof personOn>>;
beforeEach(async () => {
	google = new FakeGoogle();
	const file = (id: string, title: string, type: string, parentId: string, more: object = {}) =>
		google.files.push({ id, title, mimeType: type.includes("/") ? type : NATIVE + type, parentId, ...more });
	const mine = { owner: "ann@example.com", modifiedTime: "2026-02-25T10:00:00Z", fileSize: "1024" };
	file(SAMPLE, "Class Data", "spreadsheet", MY_DRIVE, { ...mine, fileSize: "14000" });
	file("doc0000000009", LONG, "document", MY_DRIVE, { ...mine, modifiedTime: new Date().toISOString() });
	file("folder0000002", "Signed", "folder", "folder0000001", mine);
	file("doc0000000003", "Rental agreement", "document", "folder0000002", { ...mine, fileSize: "3000" });
	file("slides0000001", "Kick-off", "presentation", "folder0000001", {
		...mine,
		modifiedTime: "2025-02-24T10:00:00Z",
	});
	// A shortcut back to the folder above.
	file("short00000002", "Back to contracts", "shortcut", "folder0000002", {
		shortcutDetails: { targetFileId: "folder0000001", targetMimeType: `${NATIVE}folder` },
	});
	google.start();
	page = await openPage(
		{
			plugins: [ROOT, AUTH, TEST_MODEL_PROVIDER],
			as: owner,
			viewport: DESKTOP,
			allowWarnings: "the Google frames are deliberately blocked",
			ownServer: "the stand-in for Google belongs to one case",
		},
		context,
	);
	await page.browser.call("Network.enable", {});
	await page.browser.call("Network.setBlockedURLs", { urls: ["*://*.google.com/*", "*://*.googleapis.com/*"] });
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
	`[...document.querySelectorAll("button, a")].find((b) => b.offsetParent && (b.getAttribute("aria-label") ?? b.innerText).trim() === ${js(name)})`;
/** A person's click on what `found` finds, once it is there. */
async function hit(found: string) {
	await page.browser.wait(`!!${found}`);
	await page.browser.wait(
		`(document.querySelectorAll("[data-press]").forEach((old) => old.removeAttribute("data-press")), ${found}.setAttribute("data-press", ""), true)`,
	);
	await page.browser.click("[data-press]");
	await page.browser.wait(`(document.querySelector("[data-press]")?.removeAttribute("data-press"), true)`);
}
const press = (name: string) => hit(button(name));
/** The same in the dialog open. */
const inDialog = (name: string) =>
	`[...document.querySelectorAll(":is([role=dialog], [role=alertdialog]) :is(button, nav a)")].find((one) => one.innerText.trim() === ${js(name)})`;
const view = (thing: string) => page.open(`/w/${ann.pi}/t/${thing}?view=${DriveView}`);
/** The address over the files. */
const address = (url: string) => page.browser.wait(`document.querySelector(${js(BAR)})?.value === ${js(url)}`);
const frame = (part: string) =>
	page.browser.wait(`document.querySelector("iframe")?.src.includes(${js(part)}) === true`);

/** Fills the page's file box, as a person's file dialog does. */
async function pick(files: string[], selector = "input[type=file]") {
	type Found = { root: { nodeId: number }; nodeId: number };
	const { root } = (await page.browser.call("DOM.getDocument", { depth: 0 })) as Found;
	const at = { nodeId: root.nodeId, selector };
	const { nodeId } = (await page.browser.call("DOM.querySelector", at)) as Found;
	await page.browser.call("DOM.setFileInputFiles", { nodeId, files });
}
/** A photograph once it stands still. */
async function still(name: string) {
	if (SHOTS) await new Promise((resolve) => setTimeout(resolve, 500));
	await shot(name);
}
/** Picks from the menu open. */
async function choose(item: string, opener = "New") {
	if (opener) await press(opener);
	const row = `[...document.querySelectorAll("[role=menuitem]")].find((one) => one.innerText.trim() === ${js(item)})`;
	await page.browser.wait(`!!${row}`);
	await still(`5-menu-${item}`);
	await hit(row);
}

const registrationSettings = async (name: string) => {
	const id = await ann.makeRegistration(name);
	await page.open(`/w/${ann.pi}/t/${id}/settings`);
	await shows("Marked for AI agents");
};

async function accountInstructions() {
	await shows("Your site admin must register separate Google apps in Pi Roam for users and AI agents.");
	await page.browser.wait(
		`!${button("Add a Google app registration")} && !${button("Refresh registrations")} && !document.querySelector("[data-google-client]")`,
	);
}

const agents = `document.querySelector('select[aria-label="Agent registration"]')`;
const viewClientPicker = `document.querySelector('select[aria-label="Drive view registration"]')`;

it("edits Web redirects in Settings without another JSON file", async () => {
	await registrationSettings("Drive view");
	const file = join(page.server.home, "view.json");
	await writeFile(file, viewClient());
	await pick([file], "input[data-google-client]");
	await shows("Client saved.");
	await press("Edit redirect URIs…");
	const field = "textarea[data-google-redirects]";
	await page.browser.type(field, "https://example.org/not-a-callback");
	await press("Save redirects");
	await shows("Enter exact Pi redirect URIs");
	await press("Cancel");
	await press("Edit redirect URIs…");
	const address = "https://example.org/x/pi.auth/callback";
	await page.browser.type(field, address);
	await press("Save redirects");
	await shows("Redirect URIs saved.");
	await press("Edit redirect URIs…");
	await page.browser.wait(`document.querySelector(${js(field)})?.value === ${js(address)}`);
});

it("explains missing registrations without offering app setup even to an admin", async () => {
	await view(await ann.account());
	await accountInstructions();
	await shows("Ask your site admin to set it up");
	await page.browser.wait(`!${agents} && !${viewClientPicker} && !${button("Continue to Google")}`);
});

it("preselects both shared registrations and offers sign-in, not setup", async () => {
	const shared = await ann.setUpBoth();
	await view(await ann.account());
	await accountInstructions();
	await page.browser.wait(
		`${agents}.value === ${js(shared.agents)} && ${viewClientPicker}.value === ${js(shared.view)}`,
	);
	await shows("Choose the same Google account both times.");
	await page.browser.wait(
		`!!${button("Continue to Google")} && !document.body.innerText.includes("Missing a registration?")`,
	);
	await still("2-shared-registrations");
});

it("uses a marked registration from Settings only for agents", async () => {
	const thing = await ann.account();
	await registrationSettings("Drive agents");
	await page.browser.click("[data-agent-marked]");
	await shows("Personal setup");
	await shot("1-setup");
	const choose = async (content: string) => {
		const file = join(page.server.home, "client.json");
		await writeFile(file, content);
		await pick([file], "input[data-google-client]");
	};
	await choose("{}");
	await shows("Choose the JSON file downloaded");
	await choose(CLIENT);
	await shows("Client saved.");
	await shows("pi.apps.googleusercontent.com");
	await shows("Connected accounts stay signed in.");
	await shot("1-ready");
	await view(thing);
	await accountInstructions();
	await page.browser.wait(`!!${agents}.value && ${viewClientPicker}.disabled`);
	const ticked = `[...document.querySelectorAll("input[type=checkbox]")].map((box) => box.checked).join()`;
	await page.browser.wait(`${ticked} === "true,true,true,true,false"`);
	await page.browser.wait(`!!${button("Continue to Google")}`);
	await shot("2-connect");
});

it("browses, opens a file in its editor, by its address too, and offers it to the message", async () => {
	const { thing } = await ann.connected(["drive", "docs", "sheets"]);
	await view(thing);
	await shows("Contracts");
	await address("https://drive.google.com/drive/my-drive");
	await press("Class Data");
	await address(`https://docs.google.com/spreadsheets/d/${SAMPLE}/edit`);
	await frame(`https://docs.google.com/spreadsheets/d/${SAMPLE}/edit?authuser=ann%40example.com`);
	// The address carries the file, for a reload or a link.
	await page.browser.wait(`location.href.includes("spreadsheet") && location.href.includes("${SAMPLE}")`);
	await page.browser.reload();
	await frame(SAMPLE);
	await shows("Contracts");
	if (SHOTS) await new Promise((resolve) => setTimeout(resolve, 9000));
	await shot("3-sheet");
	// The first press selects the address, so that what is typed or pasted replaces it. Escape brings it back.
	await page.browser.type(BAR, "nonsense");
	await address("nonsense");
	await page.browser.enter();
	await shows("Enter the address or ID of a file in Google Drive.");
	await shot("13-wrong");
	await page.browser.escape();
	await address(`https://docs.google.com/spreadsheets/d/${SAMPLE}/edit`);
	await page.browser.wait(`(document.activeElement.blur(), true)`);
	await page.browser.type(BAR, "https://drive.google.com/file/d/pdf0000000001/view?usp=sharing");
	await page.browser.enter();
	await frame("https://drive.google.com/file/d/pdf0000000001/preview");
	await address("https://drive.google.com/file/d/pdf0000000001/view");
	await page.browser.back();
	await frame(SAMPLE);
	await page.browser.size(PHONE);
	await press("Back to the folder");
	await shows("Contracts");
	await shot("4-phone");
	await choose("Document");
	await page.browser.wait(`getSelection().toString() === "Untitled document"`);
	if (SHOTS) await new Promise((resolve) => setTimeout(resolve, 500));
	await shot("15-phone-new");
});

it("creates folders and files where one is, under the name given, and opens them", async () => {
	const { thing } = await ann.connected(["drive", "docs"]);
	await view(thing);
	await press("Contracts");
	await shows("Lease.pdf");
	await choose("Folder");
	const name = "form[aria-label='New folder'] input";
	// The name offered is selected: typing replaces it.
	await page.browser.wait(`getSelection().toString() === "Untitled folder"`);
	await shows("My Drive › Contracts");
	await shot("5-new");
	await page.browser.call("Input.insertText", { text: "Rent" });
	await page.browser.wait(`document.querySelector(${js(name)}).value === "Rent"`);
	await page.browser.enter();
	await crumbs("My Drive > Contracts > Rent");
	await shows("Nothing here");
	const rent = google.files.at(-1);
	assert.deepEqual([rent?.title, rent?.parentId], ["Rent", "folder0000001"]);
	for (const [item, words, type, url] of [
		["Spreadsheet", "spreadsheet", "spreadsheet", "/spreadsheets/d/made"],
		["Presentation", "presentation", "presentation", "/presentation/d/made"],
		["Form", "form", "form", "/forms/d/made"],
	] as const) {
		await choose(item);
		await page.browser.wait(`getSelection().toString() === "Untitled ${words}"`);
		await press("Create");
		await frame(url);
		assert.equal(google.files.at(-1)?.mimeType, NATIVE + type);
		assert.equal(google.files.at(-1)?.parentId, rent?.id);
	}
	// Cancel makes nothing.
	const before = google.files.length;
	await choose("Document");
	await press("Cancel");
	await page.browser.wait(`!document.querySelector("form[aria-label='New document']")`);
	assert.equal(google.files.length, before);
	await choose("Document");
	await page.browser.wait(`getSelection().toString() === "Untitled document"`);
	await page.browser.call("Input.insertText", { text: "Rent 2027" });
	await press("Create");
	await frame("/document/d/made");
	assert.equal(google.files.at(-1)?.parentId, rent?.id);
	// Google's search may find new files late: they are listed without it.
	assert.equal(google.log.filter((one) => one === "drive search_files").length, 3 * 2);
	await shows("Rent 2027");
	await press("Google account");
	await shows("ann@example.com");
	await shot("6-account");
	await press("Disconnect");
	await shows("Pi forgets this sign-in");
	await press("Disconnect");
	await accountInstructions();
	assert.ok(!google.log.includes("revoke"));
});

it("uploads files into the folder shown, and says what didn't go", async () => {
	const { thing } = await ann.connected(["drive"]);
	await view(thing);
	await press("Contracts");
	await shows("Lease.pdf");
	const folder = await mkdtemp(join(tmpdir(), "google-upload-"));
	const file = async (name: string, content: string | Uint8Array) => {
		await writeFile(join(folder, name), content);
		return join(folder, name);
	};
	const big = new Uint8Array(7_900_000).fill(7);
	await pick([
		await file("a.docx", big),
		await file("refused.txt", "no"),
		await file("huge.zip", new Uint8Array(8 * 1024 * 1024 + 1)),
		await file("b.txt", "Hello"),
	]);
	await shows("refused.txt wasn't uploaded. The storage is full.");
	await shows(
		"huge.zip wasn't uploaded. It is over 8 MB. Upload it at drive.google.com, or connect a registration for the Drive view.",
	);
	await lists("Signed | a.docx | b.txt | Kick-off | Lease.pdf");
	await shows("7.9 MB");
	await shot("14-uploaded");
	assert.deepEqual(
		google.files.filter(({ id }) => id.startsWith("made")).map(({ parentId, title }) => [title, parentId]),
		[
			["a.docx", "folder0000001"],
			["b.txt", "folder0000001"],
		],
	);
	await press("Dismiss");
	await page.browser.wait(`!document.body.innerText.includes("wasn't uploaded")`);
	// Nobody else gets in by the address.
	const stranger = await fetch(`${page.origin}/x/catherder.google-drive/upload/guessed`, {
		method: "PUT",
		body: "{}",
	});
	assert.ok([401, 403].includes(stranger.status), String(stranger.status));
});

/** The names in the folder's list, from the top. */
const listed = `[...document.querySelectorAll("tbody td[data-column=title]")].map((cell) => cell.innerText.trim()).join(" | ")`;
const lists = (names: string) => page.browser.wait(`${listed} === ${js(names)}`);
const crumbs = (path: string) =>
	page.browser.wait(
		`document.querySelector("nav[aria-label='Folders above']")?.innerText.replace(/\\s*\\n\\s*/g, " > ").trim() === ${js(path)}`,
	);

it("shows a folder's files with owner, date and size, sorts them, and leads up and down", async () => {
	const { thing } = await ann.connected(["drive", "docs"]);
	await view(thing);
	await crumbs("My Drive");
	await shows(LONG);
	await shot("8-my-drive");
	await page.browser.click("tbody tr:first-child a");
	await crumbs("My Drive > Contracts");
	await lists("Signed | Kick-off | Lease.pdf");
	const row = `document.querySelector("tbody tr:last-child").innerText.replace(/\\s+/g, " ")`;
	await page.browser.wait(`/^ ?Lease.pdf bo .*2023 229 kB$/.test(${row})`);
	await press("Modified");
	await lists("Signed | Kick-off | Lease.pdf");
	await press("Modified");
	await lists("Signed | Lease.pdf | Kick-off");
	await page.browser.click("tbody tr:first-child a");
	await crumbs("My Drive > Contracts > Signed");
	await address("https://drive.google.com/drive/folders/folder0000002");
	await lists("Back to contracts | Rental agreement");
	await shot("9-folder");
	assert.equal(
		google.log.filter((one) => one === "drive search_files").length,
		3 * 2,
		"each folder once, two pages each",
	);
	await press("Contracts");
	await crumbs("My Drive > Contracts");
	// An address alone leads there too, with the folders above it.
	await page.open(`/w/${ann.pi}/t/${thing}/-/folder/folder0000002`);
	await crumbs("My Drive > Contracts > Signed");
	// A shortcut back up opens the folder itself, under its own name.
	await page.browser.click("tbody tr:first-child a");
	await crumbs("My Drive > Contracts");
});

/** A row of the folder's list, by its name. */
const row = (name: string) =>
	`[...document.querySelectorAll("tbody tr")].find((one) => one.querySelector("a").innerText.trim() === ${js(name)})`;
const typed = (text: string) => page.browser.call("Input.insertText", { text });
/** Drags what `from` finds onto what `to` finds, as the browser tells the page of it. */
const drag = (from: string, to: string) =>
	page.browser.wait(`(() => {
		const dataTransfer = new DataTransfer();
		const tell = (element, type) => element.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer }));
		const [a, b] = [${from}, ${to}];
		if (!a || !b) return false;
		tell(a, "dragstart");
		const taken = !tell(b, "dragover");
		if (taken) tell(b, "drop");
		tell(a, "dragend");
		return true;
	})()`);

it("renames, copies, moves and trashes from a file's menu, in the list and the tree at once", async () => {
	const { thing } = await ann.connected(["drive", "organize"]);
	await view(thing);
	await press("Contracts");
	await lists("Signed | Kick-off | Lease.pdf");
	// A right press where the pointer is.
	await page.browser.wait(
		`(${row("Lease.pdf")}.querySelector("a").dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 400, clientY: 250 })), true)`,
	);
	await choose("Rename", "");
	// The name without what says its type.
	await page.browser.wait(`getSelection().toString() === "Lease"`);
	await still("16-rename");
	await typed("Lease 2027");
	await page.browser.enter();
	await lists("Signed | Kick-off | Lease 2027.pdf");
	await choose("Make a copy", "More actions for Kick-off");
	await lists("Signed | Copy of Kick-off | Kick-off | Lease 2027.pdf");
	await shows("Kick-off copied");
	await choose("Move", "More actions for Lease 2027.pdf");
	await shows("Move “Lease 2027.pdf”");
	const here = inDialog("Move here");
	// It is there already.
	await page.browser.wait(`${here}.matches(":disabled, [aria-disabled=true], [data-disabled]")`);
	await page.browser.wait(`!!${inDialog("Signed")}`);
	await page.browser.wait(`!${inDialog("Kick-off")}`);
	await hit(inDialog("Signed"));
	await still("17-move");
	await press("Move here");
	await shows("Lease 2027.pdf moved to Signed");
	await lists("Signed | Copy of Kick-off | Kick-off");
	assert.equal(google.files.find(({ id }) => id === "pdf0000000001")?.parentId, "folder0000002");
	await still("18-moved");
	await press("Undo");
	await lists("Signed | Copy of Kick-off | Kick-off | Lease 2027.pdf");
	assert.equal(google.files.find(({ id }) => id === "pdf0000000001")?.parentId, "folder0000001");
	await choose("Move to trash", "More actions for Lease 2027.pdf");
	await shows("Move “Lease 2027.pdf” to the trash?");
	await still("19-trash");
	assert.ok(google.files.some(({ id }) => id === "pdf0000000001"));
	await hit(inDialog("Move to trash"));
	await lists("Signed | Copy of Kick-off | Kick-off");
	await shows("Open the trash");
	assert.ok(!google.files.some(({ id }) => id === "pdf0000000001"));
	// The file open goes: the folder it was in comes.
	await press("Kick-off");
	await frame("/presentation/d/slides0000001");
	await choose("Move to trash", "More actions for Kick-off");
	await hit(inDialog("Move to trash"));
	await crumbs("My Drive > Contracts");
	await lists("Signed | Copy of Kick-off");
});

it("selects several and moves them, by the bar over them and by dragging", async () => {
	const { thing } = await ann.connected(["drive", "organize"]);
	await view(thing);
	await shows("budget 9");
	const mark = (name: string, init: string) =>
		page.browser.wait(
			`(${row(name)}.querySelector("a").dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, ${init} })), true)`,
		);
	await mark("budget 9", "ctrlKey: true");
	await shows("1 selected");
	await mark("Class Data", "shiftKey: true");
	await shows("3 selected");
	await still("20-selected");
	await mark("Budget 10", "ctrlKey: true");
	await shows("2 selected");
	await drag(`${row("Class Data")}.querySelector("a")`, row("Contracts"));
	await shows("2 items moved to Contracts");
	const inside = (parent: string) =>
		google.files
			.filter(({ parentId }) => parentId === parent)
			.map(({ title }) => title)
			.sort();
	assert.deepEqual(inside("folder0000001"), ["Class Data", "Kick-off", "Lease.pdf", "Signed", "budget 9"]);
	await page.browser.wait(`!document.body.innerText.includes("selected")`);
	// A folder never goes into itself, nor a file to where it is.
	const before = google.log.length;
	await drag(`${row("Contracts")}.querySelector("a")`, row("Contracts"));
	await drag(
		`${row("Budget 10")}.querySelector("a")`,
		`document.querySelector("nav[aria-label='Google Drive'] li > div")`,
	);
	await new Promise((resolve) => setTimeout(resolve, 300));
	assert.equal(google.log.length, before);
	// Onto the tree.
	const entry = `[...document.querySelectorAll("nav[aria-label='Google Drive'] li > div")].find((one) => one.innerText.trim() === "Contracts")`;
	await drag(`${row("Budget 10")}.querySelector("a")`, entry);
	await shows("Budget 10 moved to Contracts");
	await page.browser.click(`tbody input[aria-label="Select Plan (shortcut)"]`);
	await shows("1 selected");
	await press("Move to trash");
	await hit(inDialog("Move to trash"));
	await shows("Plan (shortcut) moved to the trash");
	assert.ok(!google.files.some(({ id }) => id === "short00000001"));
});

it("says how to allow more when Google refuses a file that isn't Pi's", async () => {
	google.organized = false;
	const { thing } = await ann.connected(["drive"]);
	await view(thing);
	await choose("Move to trash", "More actions for Class Data");
	await hit(inDialog("Move to trash"));
	await shows("Class Data wasn't moved to the trash. The app isn't authorized for this file.");
	await still("21-refused");
	await press("Allow…");
	await shows("Add Google access");
	const organize = `[...document.querySelectorAll("label")].find((one) => one.innerText.includes("Organize Drive")).querySelector("input").checked`;
	await page.browser.wait(organize);
	await still("22-allow");
});

it("asks nothing, undoes the trash and takes large files once the view has its own client", async () => {
	const { thing } = await ann.connectedBoth(["drive"]);
	await view(thing);
	await choose("Move to trash", "More actions for Class Data");
	await shows("Class Data moved to the trash");
	assert.deepEqual(
		google.trash.map(({ title }) => title),
		["Class Data"],
	);
	await lists(`Contracts | budget 9 | Budget 10 | Plan (shortcut) | ${LONG}`);
	await still("23-undo");
	await press("Undo");
	await shows("Class Data restored");
	await lists(`Contracts | budget 9 | Budget 10 | Class Data | Plan (shortcut) | ${LONG}`);
	assert.deepEqual(google.trash, []);
	const file = join(await mkdtemp(join(tmpdir(), "google-large-")), "film.mp4");
	await writeFile(file, new Uint8Array(20_000_001).fill(7));
	await pick([file]);
	await shows("film.mp4 uploaded");
	await shows("20 MB");
	assert.equal(google.files.at(-1)?.fileSize, "20000001");
	assert.ok(!google.log.some((one) => one.startsWith("drive ") && one !== "drive tools/list"));
});

it("offers a newly available view registration under Add access, without interrupting browsing", async () => {
	const { thing, agents: saved } = await ann.connected(["drive"]);
	const available = await ann.setUp(
		viewClient(`${page.origin}/x/pi.auth/callback`, `${page.origin}/x/catherder.google-auth/next`),
		false,
	);
	await view(thing);
	await shows("Contracts");
	await press("Google account");
	await press("Add access…");
	await accountInstructions();
	await shows("See and organize all your files");
	await page.browser.wait(`${agents}.value === ${js(saved)} && ${viewClientPicker}.value === ${js(available)}`);
	await still("25-view-connect");
	await page.browser.wait(`!!${button("Continue to Google")}`);
});

it("keeps each name in the tree on one line, also far down", async () => {
	const { thing } = await ann.connected(["drive"]);
	await view(thing);
	await press("Open Contracts");
	await press("Open Signed");
	await shows("Rental agreement");
	const heights = `[...new Set([...document.querySelectorAll("nav[aria-label='Google Drive'] li > div")].map((row) => row.offsetHeight))].join()`;
	await page.browser.wait(`${heights} === "26"`);
	await page.browser.wait(`!${button("Open Back to contracts")}`);
	await shot("10-tree");
});

it("fills its place to the edges, on the page and in a pane, and scrolls its files rather than its bar", async () => {
	for (let n = 0; n < 60; n++)
		google.files.push({
			id: `doc00000001${n}`,
			title: `Note ${n}`,
			mimeType: `${NATIVE}document`,
			parentId: MY_DRIVE,
		});
	const { thing } = await ann.connected(["drive"]);
	const box = (what: string) => `document.querySelector(${js(what)}).getBoundingClientRect()`;
	const shell = `section[data-tree]`;
	await view(thing);
	await shows("Note 59");
	await page.browser.wait(`${box(shell)}.left === 0 && ${box(shell)}.right === innerWidth`);
	await page.browser.wait(
		`${box(shell)}.top === ${box("body header")}.bottom && ${box(shell)}.bottom === innerHeight`,
	);
	await page.browser.wait(`${box(`${shell} > header`)}.height <= 34`);
	await shot("11-page");
	const home = await ann.project(await mkdtemp(join(tmpdir(), "google-page-")));
	const session = await ann.sessionRunning(home, "return 1");
	await page.open(`/w/${ann.pi}/${home}/${session}/-/~thing/${thing}?app=pi.coding.app`);
	await shows("Note 59");
	await page.browser.wait(`${box(shell)}.right === innerWidth && ${box(shell)}.bottom === innerHeight`);
	// The pane itself has nothing left to scroll.
	const pane = `[...(function* (one) { while ((one = one.parentElement)) yield one; })(document.querySelector(${js(shell)}))]`;
	await page.browser.wait(
		`${pane}.every((one) => one.scrollHeight <= one.clientHeight || getComputedStyle(one).overflowY === "visible")`,
	);
	// Its tab says that it is Drive.
	await page.browser.wait(
		`getComputedStyle(document.querySelector("[data-pane-tab$='${thing}'] [role=tab]"), "::before").backgroundImage.startsWith("url")`,
	);
	await still("12-pane");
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
	const code = `return await tools.catherder__google_drive__account__share_file({ fileId: "pdf0000000001", emailAddress: "bo@example.com", role: "reader" })`;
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

const doubleClick = async (file: string) => {
	const point = await page.browser.evaluate<{ x: number; y: number }>(`(() => {
		const link = ${row(file)}.querySelector("a");
		link.scrollIntoView({ block: "nearest" });
		const r = link.getBoundingClientRect();
		return { x: r.left + 30, y: r.top + r.height / 2 };
	})()`);
	for (const clickCount of [1, 2])
		for (const type of ["mousePressed", "mouseReleased"])
			await page.browser.call("Input.dispatchMouseEvent", { type, ...point, button: "left", clickCount });
};

it("opens independent Drive file panes without navigating the folder or losing a hidden editor", async () => {
	const { thing, ref } = await ann.connected(["drive", "docs", "sheets"]);
	const home = await ann.project(await mkdtemp(join(tmpdir(), "google-file-")));
	const session = await ann.sessionRunning(home, "return 1");
	await page.open(`/w/${ann.pi}/${home}/${session}/-/~thing/${thing}?app=pi.coding.app`);
	await page.browser.wait(`!!${row("Class Data")}`);
	await doubleClick("Class Data");
	const sheet = `document.querySelector('iframe[title="Class Data"]')`;
	const sheetTab = `[...document.querySelectorAll('[data-pane-tab] [role=tab]')].find(tab => tab.innerText.includes("Class Data"))`;
	await frame(`https://docs.google.com/spreadsheets/d/${SAMPLE}/edit?authuser=ann%40example.com`);
	await page.browser.wait(`!!${sheetTab} && ${sheet}.getBoundingClientRect().height > 100`);
	await address("https://drive.google.com/drive/my-drive");
	await crumbs("My Drive");
	await page.browser.wait(
		`!!${button("Class Data")} && !!document.querySelector('[title="Add “Class Data” to the message"]')`,
	);
	await page.browser.evaluate(`${sheet}.dataset.original = "yes"`);
	await still("drive-file-pane");
	await hit(`${row("Contracts")}.querySelector("a")`);
	await lists("Signed | Kick-off | Lease.pdf");
	await choose("Open in new pane", "More actions for Kick-off");
	await page.browser.wait(
		`document.querySelector('iframe[title="Kick-off"]')?.src.includes("/presentation/d/slides0000001/edit")`,
	);
	await page.browser.wait(`!!document.querySelector('[title="Add “Kick-off” to the message"]')`);
	await page.browser.wait(`!!${sheetTab} && ${sheet}?.dataset.original === "yes"`);
	// The same file from the tree focuses the existing tab, not a second editor.
	await page.browser.evaluate(
		`document.querySelector('nav a[title="Class Data"]').dispatchEvent(new KeyboardEvent("keydown", {key:"Enter",ctrlKey:true,bubbles:true,cancelable:true}))`,
	);
	await page.browser.wait(`${sheet}.offsetHeight > 0 && ${sheet}.dataset.original === "yes"`);
	assert.equal(await page.browser.evaluate(`document.querySelectorAll('iframe[title="Class Data"]').length`), 1);
	await lists("Signed | Kick-off | Lease.pdf");
	await hit(`${row("Lease.pdf")}.querySelector("a")`);
	await address("https://drive.google.com/file/d/pdf0000000001/view");
	await press("Open in new pane");
	await page.browser.wait(`document.querySelectorAll('iframe[title="Lease.pdf"]').length === 2`);
	await press("Back to the folder");
	await lists("Signed | Kick-off | Lease.pdf");
	const driveTab = `document.querySelector("[data-pane-tab$='${thing}']")`;
	await hit(`${driveTab}.querySelector('button:not([role=tab])')`);
	await page.browser.wait(`!document.querySelector(${js(BAR)}) && document.querySelectorAll('iframe').length === 3`);
	await hit(sheetTab);
	await page.browser.wait(`${sheet}.offsetHeight > 0 && ${sheet}.dataset.original === "yes"`);
	await page.browser.reload();
	await page.browser.wait(`${sheet}?.src.includes("${SAMPLE}") && !!${sheetTab}`);
	await ref.disconnect!({}, context);
	await shows("This Drive file is unavailable.");
	await page.browser.wait(`!document.querySelector("iframe") && !${sheetTab}`);
});

it("opens a standalone Drive file at Google and keeps the original folder in place", async () => {
	const { thing } = await ann.connected(["drive"]);
	await view(thing);
	await page.browser.wait(`!!${row("Class Data")}`);
	await page.browser.evaluate(`window.open = (...args) => {window.lastOpen = args; return null;}`);
	await doubleClick("Class Data");
	await page.browser.wait(`!!window.lastOpen`);
	assert.deepEqual(await page.browser.evaluate("window.lastOpen"), [
		`https://docs.google.com/spreadsheets/d/${SAMPLE}/edit?authuser=ann%40example.com`,
		"_blank",
		"noopener,noreferrer",
	]);
	await press("More actions for Class Data");
	await page.browser.wait(`!!document.querySelector('[role=menuitem][href*="${SAMPLE}"]')`);
	assert.equal(await page.browser.evaluate(`document.body.innerText.includes("Open in new pane")`), false);
	await address("https://drive.google.com/drive/my-drive");
	await crumbs("My Drive");
});
