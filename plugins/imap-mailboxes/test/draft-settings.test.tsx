import assert from "node:assert/strict";
import { it, type TestContext } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import type { AttemptId } from "@earendil-works/pi-roam/v1/auth";
import type { Status } from "../contract.ts";
import { mailPage, mailStatus, Page } from "./mail-page.tsx";

async function settings(t: TestContext, section: string, names: string[], account: Partial<Status> = {}) {
	const status = mailStatus({
		host: "imap.example.invalid",
		user: "user@example.invalid",
		minutes: 5,
		last: "",
		...account,
	});
	const page = await mailPage(["read", "manage"], {
		status: async () => status,
		folders: async () => ({ folders: names.map((name) => ({ name, unread: 0, total: 0 })), error: "" }),
		list: async () => ({ rows: [], total: 0, more: false, error: "" }),
		listDrafts: async () => ({ drafts: [], error: "" }),
		setDrafts: async ({ draftFolder }) => {
			if (draftFolder === "Inbox") return { error: "Choose another folder." };
			status.draftFolder = draftFolder;
			return { error: "" };
		},
		setAgentDrafts: async ({ enabled }) => {
			status.agentDrafts = enabled;
			return { error: "" };
		},
		testSending: async ({ sending }) => ({ error: sending.port === 465 ? "Authentication failed." : "" }),
		setSending: async ({ sending }) => {
			if (sending?.sentFolder === "Inbox") return { error: "Choose another Sent folder." };
			status.sending = sending;
			return { error: "" };
		},
		googleRegistrations: async () => ({ available: false, choices: [], error: "" }),
		startSignIn: async ({ smtp }) => (smtp ? "smtp" : "imap") as AttemptId,
		finishSignIn: async ({ attempt }) => {
			status.smtpConsent = attempt === "smtp";
			return { error: "" };
		},
	});
	t.after(() => page.close(context));
	page.render(<Page />);
	const { screen, user } = page;
	const open = async (row = section) => {
		await user.click(await screen.findByLabelText("Settings"));
		await user.click(await screen.findByText(row));
	};
	await open();
	const calls = (name: string) => page.log.calls.filter(({ method }) => method === name).map(({ args }) => args);
	return { screen, user, open, log: page.log, calls };
}

it("summarizes saved mailbox settings before expanding any controls", async (t) => {
	const { screen, user } = await settings(t, "Connection", ["Deleted", "Drafts"], {
		microsoft: true,
		clientReady: true,
		organizing: true,
		trashFolder: "Deleted",
		draftFolder: "Drafts",
		agentDrafts: true,
	});
	await user.click(screen.getByText("Connection"));
	const rows = ["Connection", "Sending", "Organizing", "Draft sync", "Agent drafting"].map(
		(name) => screen.getByText(name).closest("details")!,
	);
	assert.ok(rows.every((row) => !row.open));
	assert.deepEqual(
		rows.map((row) => row.querySelector("summary small")?.textContent),
		["Microsoft · Every 5 min", "Off", "On · Trash: Deleted", "On · Drafts", "On"],
	);
	assert.equal(rows[0].parentElement, rows[1].parentElement);
	assert.notEqual(rows[1].parentElement, rows[2].parentElement);
	assert.equal(screen.queryByText(/Mail is copied|Microsoft grants full/), null);
});

it("opts into draft sync independently of organizing, suggests a Drafts folder and supports override and opt-out", async (t) => {
	const { screen, user, open, log } = await settings(t, "Draft sync", ["Inbox", "Inbox/Drafts", "Utkast", "Other"]);
	const sync = () => screen.getByLabelText("Enable draft sync") as HTMLInputElement;
	const picker = () => screen.getByLabelText("Drafts folder") as HTMLSelectElement;
	const save = () => screen.getByLabelText("Save draft sync settings") as HTMLButtonElement;
	assert.ok(screen.getByText(/Anyone with Read access can see synced drafts/));
	assert.equal(sync().checked, false);
	assert.equal(screen.queryByLabelText("Drafts folder"), null);
	assert.equal(screen.queryByLabelText("Save draft sync settings"), null);
	await user.click(sync());
	assert.equal(picker().value, "Utkast");
	assert.equal((screen.getByLabelText("Enable organizing") as HTMLInputElement).checked, false);
	await user.selectOptions(picker(), "Other");
	await user.click(save());
	await open();
	assert.ok(sync().checked);
	assert.equal(picker().value, "Other");
	assert.equal(screen.queryByLabelText("Save draft sync settings"), null);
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
	const { screen, user } = await settings(t, "Draft sync", ["Inbox", "Other"]);
	await user.click(screen.getByLabelText("Enable draft sync"));
	const save = screen.getByLabelText("Save draft sync settings") as HTMLButtonElement;
	assert.ok(save.disabled);
	await user.selectOptions(screen.getByLabelText("Drafts folder"), "Inbox");
	await user.click(save);
	assert.equal((await screen.findByRole("alert")).textContent, "Choose another folder.");
});

it("opts into and out of agent drafting independently of organizing and draft sync", async (t) => {
	const { screen, user, open, log } = await settings(t, "Agent drafting", []);
	const drafting = () => screen.getByLabelText("Enable agent drafting") as HTMLInputElement;
	const save = () => screen.getByLabelText("Save agent drafting settings") as HTMLButtonElement;
	assert.equal(drafting().checked, false);
	assert.equal(screen.queryByLabelText("Save agent drafting settings"), null);
	await user.click(drafting());
	await user.click(save());
	await open();
	assert.ok(drafting().checked);
	assert.equal(screen.queryByLabelText("Save agent drafting settings"), null);
	assert.equal((screen.getByLabelText("Enable organizing") as HTMLInputElement).checked, false);
	assert.equal((screen.getByLabelText("Enable draft sync") as HTMLInputElement).checked, false);
	await user.click(drafting());
	await user.click(save());
	await screen.findByLabelText("Settings");
	assert.deepEqual(
		log.calls.filter(({ method }) => method === "setAgentDrafts").map(({ args }) => args),
		[{ enabled: true }, { enabled: false }],
	);
	assert.ok(!log.calls.some(({ method }) => method === "setOrganizing" || method === "setDrafts"));
});

it("offers agent drafting but not draft sync for Gmail", async (t) => {
	const { screen, user, open } = await settings(t, "Agent drafting", ["Inbox", "[Gmail]/Drafts"], {
		gmail: "password",
		host: "imap.gmail.com",
	});
	assert.equal(screen.queryByLabelText("Enable draft sync"), null);
	await user.click(screen.getByLabelText("Enable agent drafting"));
	await user.click(screen.getByLabelText("Save agent drafting settings"));
	await open();
	assert.ok((screen.getByLabelText("Enable agent drafting") as HTMLInputElement).checked);
});

it("tests SMTP independently, limits credential destinations and requires a folder for Pi filing", async (t) => {
	const { screen, user, open, calls } = await settings(t, "Sending", ["Inbox", "Sent"]);
	const toggle = () => screen.getByLabelText("Enable sending") as HTMLInputElement;
	const save = () => screen.getByLabelText("Save sending settings") as HTMLButtonElement;
	const field = (name: string) => screen.getByLabelText(name) as HTMLSelectElement;
	assert.ok(!toggle().checked);
	assert.equal(screen.queryByLabelText("Save sending settings"), null);
	await user.click(toggle());
	assert.deepEqual(
		Array.from(field("SMTP server").options, ({ value }) => value),
		["smtp.example.invalid", "imap.example.invalid"],
	);
	assert.equal(field("SMTP port").value, "587");
	assert.equal(field("Sent copy").value, "pi");
	assert.ok(save().disabled);
	await user.click(screen.getByText("Test connection"));
	await screen.findByText(/Connection successful/);
	assert.deepEqual(calls("testSending"), [{ sending: { host: "smtp.example.invalid", port: 587, sentFolder: "" } }]);
	assert.deepEqual(calls("setSending"), []);
	await user.selectOptions(field("SMTP port"), "465");
	assert.equal(screen.queryByText(/Connection successful/), null);
	await user.click(screen.getByText("Test connection"));
	assert.equal((await screen.findByRole("alert")).textContent, "Authentication failed.");
	await user.selectOptions(field("SMTP server"), "imap.example.invalid");
	await user.selectOptions(field("Sent folder"), "Inbox");
	await user.click(save());
	assert.equal((await screen.findByRole("alert")).textContent, "Choose another Sent folder.");
	await user.selectOptions(field("Sent folder"), "Sent");
	await user.click(save());
	await open();
	assert.ok(toggle().checked);
	assert.equal(screen.queryByLabelText("Save sending settings"), null);
	assert.equal(field("Sent folder").value, "Sent");
	assert.equal(field("SMTP port").value, "465");
	await user.selectOptions(field("Sent copy"), "provider");
	assert.equal(screen.queryByLabelText("Sent folder"), null);
	await user.click(save());
	await open();
	await user.click(toggle());
	await user.click(save());
	await screen.findByLabelText("Settings");
	const smtp = { host: "imap.example.invalid", port: 465 };
	assert.deepEqual(calls("setSending"), [
		{ sending: { ...smtp, sentFolder: "Inbox" } },
		{ sending: { ...smtp, sentFolder: "Sent" } },
		{ sending: { ...smtp, sentFolder: "" } },
		{},
	]);
	assert.deepEqual(calls("sendDraft"), []);
});

it("restricts Domeneshop to its submission host and defaults to Pi filing", async (t) => {
	const { screen, user } = await settings(t, "Sending", ["Sent"], { host: "imap.domeneshop.com" });
	await user.click(screen.getByLabelText("Enable sending"));
	const server = screen.getByLabelText("SMTP server") as HTMLSelectElement;
	assert.equal(server.value, "smtp.domeneshop.no");
	assert.equal(server.options.length, 1);
	assert.equal((screen.getByLabelText("Sent folder") as HTMLSelectElement).value, "Sent");
});

it("defaults Gmail to provider filing and supports saving without a separate test", async (t) => {
	const { screen, user, calls } = await settings(t, "Sending", [], { gmail: "password", host: "imap.gmail.com" });
	await user.click(screen.getByLabelText("Enable sending"));
	assert.equal((screen.getByLabelText("SMTP server") as HTMLSelectElement).options.length, 1);
	assert.equal(screen.queryByLabelText("Sent folder"), null);
	await user.click(screen.getByLabelText("Save sending settings"));
	await screen.findByLabelText("Settings");
	assert.deepEqual(calls("setSending"), [{ sending: { host: "smtp.gmail.com", port: 587, sentFolder: "" } }]);
	assert.deepEqual(calls("testSending"), []);
});

it("authorizes Microsoft SMTP separately before enabling it and preserves the grant on reconnect", async (t) => {
	const userName = "user@outlook.com";
	const email = "display@example.invalid";
	const { screen, user, open, calls } = await settings(t, "Connection", [], {
		microsoft: true,
		clientReady: true,
		host: "outlook.office365.com",
		user: userName,
		email,
	});
	const toggle = () => screen.getByLabelText("Enable sending") as HTMLInputElement;
	assert.equal(screen.queryByLabelText("Enable sending"), null);
	assert.equal(screen.getByText("Reconnect with Microsoft").dataset.target, "microsoft");
	await user.clear(screen.getByLabelText("Display address (optional)"));
	await user.click(screen.getByText("Sending"));
	const authorize = screen.getByText("Authorize sending with Microsoft");
	assert.equal(authorize.dataset.target, "microsoft-smtp");
	await user.click(authorize);
	await screen.findByLabelText("Enable sending");
	assert.ok(screen.getByText("Sending").closest("details")?.open);
	const request = { method: "oauth", user: userName, email, minutes: 5, smtp: true };
	assert.deepEqual(calls("startSignIn"), [request]);
	assert.deepEqual(calls("finishSignIn"), [{ attempt: "smtp" }]);
	assert.deepEqual(calls("setSending"), []);
	assert.ok(!toggle().disabled && !toggle().checked);
	await user.click(toggle());
	assert.equal((screen.getByLabelText("SMTP port") as HTMLSelectElement).options.length, 1);
	const server = screen.getByLabelText("SMTP server") as HTMLSelectElement;
	assert.equal(server.value, "smtp-mail.outlook.com");
	await user.selectOptions(server, "smtp.office365.com");
	await user.click(screen.getByLabelText("Save sending settings"));
	await open();
	assert.deepEqual(calls("setSending"), [{ sending: { host: "smtp.office365.com", port: 587, sentFolder: "" } }]);
	const reconnect = screen.getByText("Reconnect with Microsoft");
	assert.equal(reconnect.dataset.target, "microsoft-smtp");
	await user.click(reconnect);
	await screen.findByLabelText("Settings");
	assert.deepEqual(calls("startSignIn"), [request, request]);
});
