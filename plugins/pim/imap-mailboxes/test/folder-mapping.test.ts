import assert from "node:assert/strict";
import { it } from "node:test";
import { detectFolders, listedFolders } from "../folder-mapping.ts";

it("uses selectable LIST flags ahead of local name guesses, but only while mirrored", () => {
	const listed = listedFolders(
		new Map([
			["Custom/Writing", { flags: new Set(["\\Drafts"]) }],
			["Deleted", { flags: new Set(["\\TRASH"]) }],
			["Container", { flags: new Set(["\\Noselect", "\\Trash"]) }],
		]),
	);
	const names = ["Inbox", "Trash", "Drafts"];
	assert.deepEqual(detectFolders([...names, "Custom/Writing", "Deleted"], listed), {
		drafts: "Custom/Writing",
		trash: "Deleted",
	});
	assert.deepEqual(detectFolders(names, listed), { drafts: "Drafts", trash: "Trash" });
});

it("recognizes common and localized folders without changing their names", () => {
	for (const [drafts, trash] of [
		["Drafts", "Trash"],
		["DRAFTS", "Deleted Items"],
		["Inbox/Draft", "Inbox/Deleted"],
		["Kladd", "Slettede elementer"],
		["[Gmail]/Utkast", "[Gmail]/Papirkurv"],
		["[Google Mail]/Entwürfe", "[Google Mail]/Papierkorb"],
		["[Gmail]/下書き", "[Gmail]/ゴミ箱"],
	]) {
		assert.deepEqual(detectFolders(["Inbox", drafts, trash, "Work/Drafts", "Work/Trash"], {}), { drafts, trash });
	}
});

it("never breaks ties, reuses a role or guesses inside arbitrary folders", () => {
	const listed = listedFolders(
		new Map([
			["Drafts", { flags: new Set(["\\Drafts"]) }],
			["Other", { flags: new Set(["\\Drafts"]) }],
		]),
	);
	assert.deepEqual(detectFolders(["Drafts", "Other", "Trash"], listed), { trash: "Trash" });
	assert.deepEqual(detectFolders(["Drafts", "Inbox/Kladder", "Trash", "Deleted"], {}), {});
	assert.deepEqual(detectFolders(["Team/Drafts", "[Gmail]/Work/Trash", "Trash old"], {}), {});
	assert.deepEqual(detectFolders(["Shared"], { drafts: "Shared", trash: "Shared" }), {});
});

it("refuses unsafe paths even if flagged", () => {
	for (const name of ["Inbox", "*", "%", "A/B*", 'A"B', "A\\B", "A\nB", "../Drafts", "/Trash", "X/cur"]) {
		assert.deepEqual(detectFolders([name], { drafts: name }), {});
		assert.deepEqual(detectFolders([name], { trash: name }), {});
	}
});
