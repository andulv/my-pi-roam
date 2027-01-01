import assert from "node:assert/strict";
import { it, type TestContext } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import { pageStandIns, standIn, standInValue } from "@earendil-works/pi-roam/v1/testing/page";
import { PageView, usePageView } from "@earendil-works/pi-roam/v1/web";
import { Mailbox, Reader, type Status } from "../contract.ts";
import web from "../web.tsx";

function Page() {
	return <PageView current page={usePageView()} />;
}

async function unexpected(): Promise<never> {
	throw new Error("Unexpected mailbox operation");
}

async function settings(t: TestContext, names: string[], gmail?: Status["gmail"]) {
	const pi = ids.workspace("pi");
	const id = ids.thing("test", Mailbox);
	const ready = standInValue(true);
	const status: Status = {
		app: id,
		microsoft: false,
		clientReady: false,
		organizing: false,
		trashFolder: "",
		changes: [],
		revision: 0,
		host: gmail ? "imap.gmail.com" : "imap.example.invalid",
		...(gmail && { gmail }),
		port: 993,
		user: "user@example.invalid",
		minutes: 5,
		phase: "",
		last: "",
		attempt: "",
		error: "",
		available: true,
	};
	const page = await pageStandIns(
		{
			tree: {
				workspace: pi,
				kind: ids.kind("pi.things.pi"),
				name: "Root",
				things: [{ thing: id, kind: Mailbox.name, name: "Mail", ticks: ["read", "manage"] }],
			},
			serve: [
				standIn(Mailbox, ({ self }) => ({
					ready: () => ready.watch(self),
					status: async () => status,
					folders: async () => ({ folders: names.map((name) => ({ name, unread: 0, total: 0 })), error: "" }),
					list: async () => ({ rows: [], total: 0, more: false, error: "" }),
					listDrafts: async () => ({ drafts: [], error: "" }),
					setDrafts: async ({ draftFolder }) => {
						if (draftFolder === "Inbox") return { error: "Choose another folder." };
						status.draftFolder = draftFolder;
						return { error: "" };
					},
					setOrganizing: unexpected,
					configure: unexpected,
					refresh: unexpected,
					googleRegistrations: async () => ({ available: false, choices: [], error: "" }),
					startSignIn: unexpected,
					finishSignIn: unexpected,
					create_folder: unexpected,
					move: unexpected,
					move_folder: unexpected,
					mark_read: unexpected,
					trash: unexpected,
					run: unexpected,
					openMail: unexpected,
					loadDraft: unexpected,
					saveDraft: unexpected,
					discardDraft: unexpected,
					replyReferences: unexpected,
					download: unexpected,
				})),
			],
			builtIns: ["things", "transcript", "mentions", "preferences", "files"],
			facets: [{ name: "catherder.imap-mailboxes", facet: web }],
			address: `/w/${pi}/t/${id}?view=${Reader}`,
		},
		context,
	);
	t.after(() => page.close(context));
	page.render(<Page />);
	const { screen, user } = page;
	const open = async () => {
		await user.click(await screen.findByLabelText("Settings"));
		await screen.findByLabelText("Enable organizing");
	};
	await open();
	return { screen, user, open, log: page.log };
}

it("opts into draft sync independently of organizing, suggests a Drafts folder and supports override and opt-out", async (t) => {
	const { screen, user, open, log } = await settings(t, ["Inbox", "Inbox/Drafts", "Utkast", "Other"]);
	const sync = () => screen.getByLabelText("Enable draft sync") as HTMLInputElement;
	const picker = () => screen.getByLabelText("Drafts folder") as HTMLSelectElement;
	const save = () => screen.getByText("Save draft sync settings") as HTMLButtonElement;
	assert.ok(screen.getByText(/People and agents with Read access can read synced drafts/));
	assert.equal(sync().checked, false);
	assert.ok(picker().disabled && save().disabled);
	await user.click(sync());
	assert.equal(picker().value, "Utkast");
	assert.equal((screen.getByLabelText("Enable organizing") as HTMLInputElement).checked, false);
	await user.selectOptions(picker(), "Other");
	await user.click(save());
	await open();
	assert.ok(sync().checked);
	assert.equal(picker().value, "Other");
	assert.ok(save().disabled);
	await user.click(sync());
	await user.click(save());
	await screen.findByLabelText("Settings");
	assert.deepEqual(
		log.calls.filter(({ method }) => method === "setDrafts").map(({ args }) => args),
		[{ draftFolder: "Other" }, { draftFolder: "" }],
	);
	assert.ok(!log.calls.some(({ method }) => method === "setOrganizing" || method === "refresh"));
});

it("requires an explicit folder when none is recognized and displays save errors", async (t) => {
	const { screen, user } = await settings(t, ["Inbox", "Other"]);
	await user.click(screen.getByLabelText("Enable draft sync"));
	const save = screen.getByText("Save draft sync settings") as HTMLButtonElement;
	assert.ok(save.disabled);
	await user.selectOptions(screen.getByLabelText("Drafts folder"), "Inbox");
	await user.click(save);
	assert.equal((await screen.findByRole("alert")).textContent, "Choose another folder.");
});

it("does not offer draft sync for Gmail", async (t) => {
	const { screen } = await settings(t, ["Inbox", "[Gmail]/Drafts"], "password");
	assert.equal(screen.queryByLabelText("Enable draft sync"), null);
});
