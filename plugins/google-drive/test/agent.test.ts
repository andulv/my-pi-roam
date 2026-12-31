// Google's tools as agents use them: real sessions with real workers in a project, whose model runs one script. The
// account lives in Pi, above them, and a person answers Google's questions.
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, it } from "node:test";
import {
	BACKGROUND_CONTEXT as context,
	Request,
	type RequestId,
	RequestInbox,
	type SessionId,
	sleep,
	until,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { TEST_MODEL_PROVIDER, within } from "@earendil-works/pi-roam/v1/testing";
import type { ConversationView } from "@earendil-works/pi-roam/v1/web";
import type { AccountId } from "../contract.ts";
import { AUTH, type Pi, startPi } from "./pi.ts";

let p: Pi;
let folder: string;
let home: WorkspaceId;
let account: AccountId;
beforeEach(async () => {
	folder = await mkdtemp(join(tmpdir(), "google-agent-"));
	p = await startPi([AUTH, TEST_MODEL_PROVIDER]);
	account = (await p.connected()).thing;
	home = await p.project(folder);
});
afterEach(async () => {
	await p.close();
	await rm(folder, { recursive: true, force: true });
});

const G = "tools.catherder__google_drive__account__";
/** Runs `code` as an agent's script; what the model read of its end. */
async function script(code: string): Promise<string> {
	const session = await p.sessionRunning(home, code);
	await p.write(session, "Go.");
	return answerIn(session);
}
/** What the model read of its script's end, once it answered `times` times. */
const answerIn = (session: SessionId, times = 1) =>
	p.asAnn(async (ctx) => {
		const read = withTicks(await p.mainOf(session, ctx), "read")!;
		const all = (view: unknown, kind: string) =>
			((view as ConversationView | null)?.entries ?? [])
				.filter((entry) => entry.kind === kind)
				.map((entry) => JSON.stringify(entry.model));
		const answered = (now: unknown) =>
			all(now, "pi.assistant").filter((one) => one.includes("Done.")).length >= times;
		const view = await until(read.view, answered, within("the answer", ctx));
		return all(view, "pi.tool-result").at(-1) ?? "";
	});
/** The question somebody has to answer now. */
const asked = () =>
	p.asAnn(async (ctx): Promise<RequestId> => {
		const inbox = await ctx.get(RequestInbox, {});
		for (;;) {
			const now = inbox.revision.value;
			const [row] = (await inbox.actionablePage({ limit: 1 }, ctx)).rows;
			if (row) return row.request;
			await until(inbox.revision, (next) => next !== now, within("Google's question", ctx));
		}
	});

it("finds Google's tools with their own descriptions, and Pi's beside them", async () => {
	const said = await script(
		`return await api("catherder__google_drive__account__search_files", "catherder__google_drive__account__edit_doc", "catherder__google_drive__account__get_values")`,
	);
	assert.match(said, /Google's words for search_files/);
	assert.match(said, /Returns \{ files: \{ id: string, title: string \}\[\] \}/);
	assert.match(said, /Only ann@example\.com; may be left out/);
	assert.match(said, /Edits a Google Doc by its words/);
	// Sheets wasn't granted.
	assert.doesNotMatch(said, /Google's words for get_values/);
});

it("edits a document by its words, named by its address", async () => {
	const said = await script(`
		const documentId = "https://docs.google.com/document/d/doc0000000001/edit#heading=h.1";
		await ${G}edit_doc({ documentId, edits: [{ find: "March", replace: "April" }, { after: "END", markdown: "## Next\\n\\n- *call* Bo" }] });
		return (await ${G}outline_doc({ documentId })).outline;`);
	assert.deepEqual(p.google.doc.show(), [
		"HEADING_1 Plan",
		"We start in April.",
		"HEADING_2 Next",
		"(BULLET 0) <italic:call> Bo",
	]);
	assert.match(said, /HEADING_2 Next/);
});

it("says why an edit doesn't fit and changes nothing", async () => {
	const said = await script(`return await ${G}edit_doc({ documentId: "doc0000000001", edits: [{ remove: "May" }] })`);
	assert.match(said, /isn't in the document.*Nothing was changed/);
	assert.equal(p.google.doc.revision, 1);
});

const SHARE = `return await ${G}share_file({ fileId: "pdf0000000001", emailAddress: "bo@example.com", role: "reader" })`;

it("waits for the person where Google asks, and goes on with their choice", async () => {
	const running = script(SHARE);
	const request = await asked();
	assert.equal(p.google.shared.length, 0, "nothing before the answer");
	await p.asAnn(async (ctx) =>
		(await ctx.get(Request, { request })).answer!({ answer: { choice: "ALLOW_ONCE" } }, ctx),
	);
	assert.match(await running, /shareableLink/);
	assert.deepEqual(p.google.shared, [{ fileId: "pdf0000000001", emailAddress: "bo@example.com", role: "reader" }]);
});

it("does nothing when the person declines, and tells the agent", async () => {
	const running = script(SHARE);
	const request = await asked();
	await p.asAnn(async (ctx) => (await ctx.get(Request, { request })).decline!({}, ctx));
	assert.match(await running, /The user declined/);
	assert.equal(p.google.shared.length, 0);
});

it("saves a file from Drive in the folder it works in, and uploads one", async () => {
	// As large as an upload may be.
	await writeFile(join(folder, "notes.txt"), "x".repeat(8 * 1024 * 1024));
	const said = await script(`
		await ${G}save_file({ fileId: "pdf0000000001", path: "lease.pdf" });
		return await ${G}upload_file({ path: "notes.txt", contentMimeType: "text/plain", title: "Notes", parentId: "https://drive.google.com/drive/folders/folder0000001" });`);
	assert.equal(await readFile(join(folder, "lease.pdf"), "utf8"), "%PDF", said);
	const [notes] = p.google.files.filter(({ title }) => title === "Notes");
	assert.equal(notes?.parentId, "folder0000001", said);
});

it("has no tools once the account is disconnected", async () => {
	const ref = p.hold(account);
	await until(ref.state, ({ kind }) => kind === "live", within("the account", context));
	await ref.disconnect!({}, context);
	assert.match(await script(`return String("catherder__google_drive__account__search_files" in tools)`), /false/);
});

it("gives a session that already runs the tools of an account connected in it meanwhile", async () => {
	const code = `return String("catherder__google_drive__account__search_files" in tools)`;
	const session = await p.sessionRunning(home, code);
	const ref = p.hold(account);
	await until(ref.state, ({ kind }) => kind === "live", within("the account", context));
	await ref.disconnect!({}, context);
	await p.write(session, "Go.");
	assert.match(await answerIn(session), /false/);
	await p.connect(ref, ["drive", "docs"]);
	await sleep(1_000, context);
	await p.write(session, "Again.");
	assert.match(await answerIn(session, 2), /true/);
});
