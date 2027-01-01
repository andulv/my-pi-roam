import assert from "node:assert/strict";
import { it, type TestContext } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { type AttemptId, flowOf } from "@earendil-works/pi-roam/v1/auth";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import { pageStandIns, standIn, standInValue } from "@earendil-works/pi-roam/v1/testing/page";
import { componentOf, PageView, usePageView } from "@earendil-works/pi-roam/v1/web";
import { SignInForm } from "@earendil-works/pi-roam/v1/web/auth";
import { Mailbox, Reader, type Status } from "../contract.ts";
import web from "../web.tsx";

const pi = ids.workspace("pi");
const id = ids.thing("test", Mailbox);
const address = "reader@example.invalid";
const account = { host: "imap.gmail.com", port: 993, user: address };
const work = { id: "work", name: "Work", clientId: "one", web: true };
const home = { id: "home", name: "Home", clientId: "two", web: true };
const desktop = { id: "local", name: "Local", clientId: "three", web: false };
async function unexpected(): Promise<never> {
	throw new Error("Unexpected mailbox operation");
}
function Page() {
	return <PageView current page={usePageView()} />;
}

async function mailbox(t: TestContext, choices: (typeof work)[], origin = "") {
	const ready = standInValue(true);
	let status: Status = {
		app: id,
		microsoft: false,
		clientReady: true,
		organizing: false,
		trashFolder: "",
		changes: [],
		revision: 0,
		host: "",
		port: 993,
		user: "",
		minutes: 5,
		phase: "",
		last: "",
		attempt: "",
		error: "",
		available: false,
	};
	let grant = { registration: "", minutes: 0 };
	const page = await pageStandIns(
		{
			tree: {
				workspace: pi,
				kind: ids.kind("pi.things.pi"),
				name: "Root",
				things: [{ thing: id, kind: Mailbox.name, name: "Mail", ticks: ["read", "organize", "manage"] }],
			},
			serve: [
				standIn(Mailbox, ({ self }) => ({
					ready: () => ready.watch(self),
					status: async () => status,
					googleRegistrations: async () => ({ available: !!choices.length, choices, error: "" }),
					startSignIn: async ({ registration, minutes }) => {
						grant = { registration: registration ?? "", minutes };
						return "attempt" as AttemptId;
					},
					finishSignIn: async () => {
						status = { ...status, ...account, ...grant, gmail: "oauth", available: true };
						return { error: "" };
					},
					configure: async ({ host, port, user, minutes }) => {
						status = { ...status, host, port, user, minutes, gmail: status.gmail ?? "password", available: true };
						return { error: "" };
					},
					folders: async () => ({ folders: [], error: "" }),
					list: async () => ({ rows: [], total: 0, more: false, error: "" }),
					shareDraft: unexpected,
					setAgentDrafts: unexpected,
					agentListDrafts: unexpected,
					agentGetDraft: unexpected,
					agentCreateDraft: unexpected,
					agentReplyDraft: unexpected,
					agentUpdateDraft: unexpected,
					setDrafts: unexpected,
					setOrganizing: unexpected,
					create_folder: unexpected,
					move: unexpected,
					move_folder: unexpected,
					mark_read: unexpected,
					trash: unexpected,
					refresh: unexpected,
					run: unexpected,
					openMail: unexpected,
					listDrafts: async () => ({ drafts: [], error: "" }),
					loadDraft: unexpected,
					saveDraft: unexpected,
					discardDraft: unexpected,
					replyReferences: unexpected,
					download: unexpected,
				})),
			],
			builtIns: ["things", "layout", "transcript", "mentions", "preferences", "files"],
			facets: [{ name: "catherder.imap-mailboxes", facet: web }],
			components: [
				componentOf(SignInForm, ({ name, methods, flow, forThing, label, onDone }) => {
					assert.equal(flow, flowOf(Mailbox));
					assert.equal(forThing?.thing, id);
					assert.equal(forThing?.target, name === "Google" ? "google" : "microsoft");
					assert.deepEqual(methods, [name === "Google" ? "google" : "oauth"]);
					return (
						<button type="button" onClick={async () => onDone(await forThing!.start(methods![0], context))}>
							{label}
						</button>
					);
				}),
			],
			address: `${origin}/w/${pi}/t/${id}?view=${Reader}`,
		},
		context,
	);
	t.after(() => page.close(context));
	page.render(<Page />);
	const { screen, user } = page;
	await user.selectOptions(await screen.findByLabelText("Account type"), "gmail");
	const calls = (name: string) => page.log.calls.filter(({ method }) => method === name).map(({ args }) => args);
	const interval = async (minutes: number) => {
		const field = screen.getByLabelText(/Refresh interval/);
		await user.clear(field);
		await user.type(field, String(minutes));
	};
	const settings = async () => {
		await screen.findByText(address);
		assert.equal(screen.queryByLabelText("Move to"), null);
		await user.click(screen.getByLabelText("Settings"));
		await screen.findByText("Account settings");
		assert.equal(screen.queryByLabelText("Account type"), null);
		assert.equal((screen.getByLabelText("Enable organizing") as HTMLInputElement).checked, false);
		assert.equal(screen.queryByRole("radio"), null);
	};
	return { screen, user, calls, interval, settings };
}

it("connects Gmail without a registration using a grouped app password, then saves only the interval", async (t) => {
	const { user, screen, calls, interval, settings } = await mailbox(t, []);
	await screen.findByText(/Ask your site admin to check Google app registrations in Settings/);
	const app = screen.getByRole("combobox", { name: "Google application" }) as HTMLSelectElement;
	assert.equal(app.disabled, true);
	assert.equal(app.selectedOptions[0].text, "No applications available");
	assert.equal(screen.queryByText("Sign in with Google"), null);
	await user.click(screen.getByRole("radio", { name: /Google app password/ }));
	assert.equal(screen.getByRole("link").getAttribute("href"), "https://myaccount.google.com/apppasswords");
	assert.ok(screen.getByText(/2-Step Verification.*unavailable.*normal Google password or a passkey/));
	assert.equal(screen.queryByLabelText("IMAP server"), null);
	assert.equal(screen.queryByLabelText("Email address"), null);
	await user.type(screen.getByLabelText("Gmail address"), address);
	const password = screen.getByLabelText("Google app password") as HTMLInputElement;
	assert.equal(password.type, "password");
	await user.type(password, "invalid");
	await user.click(screen.getByText("Connect and sync"));
	await screen.findByText(/Enter the 16 letters/);
	assert.equal(password.value, "");
	assert.deepEqual(calls("configure"), []);
	await user.click(password);
	await user.paste("abcd efgh\u00a0ijkl mnop");
	await user.click(screen.getByText("Connect and sync"));
	await settings();
	assert.equal(password.value, "");
	assert.ok((screen.getByLabelText("Gmail address") as HTMLInputElement).readOnly);
	await interval(0);
	await user.click(screen.getByText("Save changes"));
	await screen.findByLabelText("Settings");
	await settings();
	await user.type(screen.getByLabelText("Google app password"), "qrst uvwx yzab cdef");
	await user.click(screen.getByText("Save changes"));
	await screen.findByLabelText("Settings");
	assert.deepEqual(calls("configure"), [
		{ ...account, minutes: 5, password: "abcdefghijklmnop" },
		{ ...account, minutes: 0, password: "" },
		{ ...account, minutes: 0, password: "qrstuvwxyzabcdef" },
	]);
	assert.deepEqual(calls("startSignIn"), []);
});

it("asks Google for the address through the selected Users registration and keeps it on reconnect", async (t) => {
	const choices = [work, desktop, home];
	const { screen, user, calls, interval, settings } = await mailbox(t, choices);
	const selector = "Google application";
	await screen.findByRole("option", { name: "Work" });
	const app = screen.getByLabelText(selector) as HTMLSelectElement;
	assert.deepEqual(
		Array.from(app.options, ({ value }) => value),
		["", "work", "home"],
	);
	assert.equal(app.value, "");
	assert.ok(screen.getByRole("radio", { name: /Registered application \(recommended\)/, checked: true }));
	assert.ok(screen.getByText(/People and agents with Read access/));
	assert.ok(screen.getByText(/permanently delete mail/));
	assert.equal(screen.queryByText("Sign in with Google"), null);
	assert.equal(screen.queryByRole("textbox"), null);
	assert.equal(document.querySelector('input[type="password"]'), null);
	await user.selectOptions(app, "home");
	await interval(1441);
	assert.equal(screen.queryByText("Sign in with Google"), null);
	await interval(0);
	await user.click(screen.getByText("Sign in with Google"));
	await settings();
	assert.deepEqual(calls("startSignIn"), [{ method: "google", user: "", minutes: 0, registration: "home" }]);
	assert.deepEqual(calls("finishSignIn"), [{ attempt: "attempt" }]);
	assert.equal(((await screen.findByLabelText(selector)) as HTMLSelectElement).value, "home");
	assert.ok(screen.getByText("Reconnect with Google"));
	await interval(15);
	await user.click(screen.getByText("Save changes"));
	await screen.findByLabelText("Settings");
	assert.deepEqual(calls("configure"), [{ ...account, minutes: 15, password: "" }]);
	choices.splice(1);
	await settings();
	await screen.findByText(/previous registration is unavailable/);
	assert.equal(screen.queryByText("Reconnect with Google"), null);
	await user.selectOptions(screen.getByLabelText(selector), "work");
	await user.click(screen.getByText("Reconnect with Google"));
	await screen.findByLabelText("Settings");
	assert.deepEqual(calls("startSignIn").at(-1), { method: "google", user: "", minutes: 15, registration: "work" });
});

it("preselects a sole Desktop registration on loopback and limits each provider to its own sign-in method", async (t) => {
	const { user, screen, calls } = await mailbox(t, [desktop], "http://127.0.0.1:8799");
	await screen.findByText("Sign in with Google");
	assert.ok(screen.getByText(/register the app in Google Cloud Console/));
	const app = screen.getByRole("combobox", { name: "Google application" }) as HTMLSelectElement;
	assert.equal(app.disabled, false);
	assert.equal(app.options.length, 1);
	assert.equal(app.value, "local");
	assert.equal(app.selectedOptions[0].text, "Local");
	await user.selectOptions(screen.getByLabelText("Account type"), "microsoft");
	await user.type(screen.getByLabelText("Microsoft sign-in address"), address);
	await screen.findByText("Sign in with Microsoft");
	await user.selectOptions(screen.getByLabelText("Account type"), "gmail");
	await user.click(await screen.findByText("Sign in with Google"));
	await screen.findByText(address);
	assert.deepEqual(calls("startSignIn"), [{ method: "google", user: "", minutes: 5, registration: "local" }]);
});
