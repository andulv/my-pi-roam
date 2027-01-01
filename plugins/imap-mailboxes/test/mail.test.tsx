import assert from "node:assert/strict";
import { it } from "node:test";
import { BACKGROUND_CONTEXT as context, defineFacet } from "@earendil-works/pi-roam/v1";
import type { AttemptId } from "@earendil-works/pi-roam/v1/auth";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import { pageStandIns, standIn, standInValue } from "@earendil-works/pi-roam/v1/testing/page";
import { Components, componentOf, PageView, useLinks, usePageView } from "@earendil-works/pi-roam/v1/web";
import { SignInForm } from "@earendil-works/pi-roam/v1/web/auth";
import { type SessionSide, SessionSideProvider } from "@earendil-works/pi-roam/v1/web/transcript";
import { fireEvent, waitFor, within } from "@testing-library/dom";
import { useState } from "react";
import { composePart } from "../compose-pane.tsx";
import { type Change, type Draft, type DraftState, Mailbox, MicrosoftApp, type Progress, Reader } from "../contract.ts";
import { displayHtml } from "../display-html.ts";
import { ImportView } from "../import-view.tsx";
import { emptyFrame, framePath, sandbox } from "../mail-frame.ts";
import { cleanBody, safeMarkup } from "../markup.ts";
import { mailRoute, messagePart } from "../message-pane.tsx";
import { readerStyle } from "../reader-style.ts";
import web from "../web.tsx";

const pi = ids.workspace("pi");
const id = ids.thing("test", Mailbox);
const readOnly = { organizing: false, trashFolder: "", changes: [], revision: 0 };
async function unexpected(): Promise<never> {
	throw new Error("Unexpected mailbox operation");
}
function Page() {
	return <PageView current page={usePageView()} />;
}
it("strips active and remote HTML, even inside styled content", () => {
	const safe = safeMarkup(
		'<meta http-equiv="refresh" content="0;url=https://evil.invalid"><script>alert()</script><p onclick="bad()">Hello <img src="https://evil.invalid"><b style="background:url(https://evil.invalid)">there</b></p>',
	);
	assert.match(safe, /<b>there<\/b>/);
	assert.doesNotMatch(safe, /evil|script|onclick/);
});
it("uses only the built-in stylesheet and keeps pasted spreadsheets separate from layout tables", () => {
	const safe = safeMarkup(`<style>p{color:magenta}</style><p>Hello</p><p><br></p><p><strong>Hours</strong></p>
 <table class="sender" style="width:5000px"><tbody><tr><td>Date</td><td>Task</td><td>Hours</td></tr>
 <tr><td>Friday 13</td><td>A description that needs to wrap in a narrow mailbox pane</td><td>7,5</td></tr></tbody></table>
 <table role="presentation"><tr><td>A</td><td>B</td></tr><tr><td>C</td><td>D</td></tr></table>`);
	const doc = new window.DOMParser().parseFromString(safe, "text/html");
	assert.equal(doc.querySelectorAll("style").length, 1);
	assert.equal(doc.querySelector("style")?.textContent, readerStyle);
	assert.ok(!doc.querySelector("[style],.sender,p br"));
	assert.equal(doc.querySelector(".section")?.textContent, "Hours");
	assert.equal(doc.querySelectorAll(".sheet").length, 1);
	assert.equal(doc.querySelectorAll("table").length, 2);
	assert.equal(doc.querySelector(".sheet .number")?.textContent, "7,5");
	assert.match(doc.querySelector("tr:last-child td.prose")?.textContent ?? "", /wrap/);
});
it("removes nested newsletter layout and spacer cells from quotes and pastes, without losing a data grid", () => {
	const html = `<table><tr><td>&nbsp;</td><td>
        <table role="presentation"><tr><th><p>Reminder</p></th><td><img src="https://evil.invalid"></td></tr>
        <tr><td>First</td><td>Second</td></tr></table>
        <table><tr><td><br></td></tr></table>
        <table><tr><th>Date</th><th>Amount</th></tr><tr><td>Monday</td><td>15</td></tr></table>
        </td></tr></table>`;
	for (const mode of ["quote", "paste"] as const) {
		const body = cleanBody(html, mode);
		assert.equal(body.querySelectorAll("table").length, 1);
		assert.equal(body.querySelector("td")?.textContent, "Monday");
		assert.equal(body.querySelector("p")?.textContent, "Reminder");
		assert.ok(!body.querySelector("strong"));
		assert.match(body.textContent, /FirstSecond/);
		assert.ok(!body.querySelector("br,img"));
	}
});
it("keeps a one-row pair of paragraphs together across a layout table without flattening the emphasis", () => {
	const body = cleanBody(
		`<table><tr><td><p>Quantity</p></td><td><table><tr><td><p><b>3</b></p></td></tr></table></td></tr></table>`,
		"quote",
	);
	assert.equal(body.innerHTML, "<p>Quantity — <b>3</b></p>");
});
it("keeps design in a scriptless frame, with external requests gated separately from links and CID", () => {
	const html = `<html><head><style>p{color:green}</style><link rel="stylesheet" href="https://example.org/font.css"><meta http-equiv="refresh" content="0;url=https://example.org/"></head><body onload="bad()"><form><input></form><script>bad()</script><iframe></iframe><p style="padding:10px">hello</p><a href="javascript:bad()">bad</a><a href="https://example.org">ok</a><img src="https://example.org/pic" srcset="https://example.org/big 2x" onerror="bad()"><img src="cid:logo"></body></html>`;
	for (const remote of [false, true]) {
		const { root, external } = displayHtml(html, remote);
		assert.ok(external);
		assert.match(root.querySelector("head")?.textContent ?? "", /color:green/);
		assert.equal(root.querySelector("p")?.style.padding, "10px");
		assert.equal(root.querySelectorAll("img[src],link").length, remote ? 2 : 0);
		assert.equal(root.querySelector("img[data-cid]")?.getAttribute("data-cid"), "logo");
		assert.equal(root.querySelectorAll("a[href]").length, 1);
		assert.equal(root.querySelector("a[href]")?.getAttribute("rel"), "noopener noreferrer");
		assert.ok(!root.querySelector("iframe,form,meta,input,script,[srcset],[onerror],[onload]"));
		const csp = emptyFrame(remote).headers["Content-Security-Policy"];
		assert.equal(csp.includes("https:"), remote);
		assert.doesNotMatch(csp, /allow-scripts|allow-forms/);
	}
});
it("cleans the same editable subset for paste and replies, excluding hidden previews and preserving image labels", () => {
	const html = `<title>Duplicate</title><div style="display:none">Preheader</div><p hidden>Hidden</p><p style="font-weight:700">Label</p><hr><a href="https://example.org/"><img alt="View order" src="https://example.org/image"></a>`;
	for (const mode of ["quote", "paste"] as const) {
		const body = cleanBody(html, mode);
		assert.equal(body.textContent, "LabelView order");
		assert.equal(body.querySelector("strong")?.textContent, "Label");
		assert.equal(body.querySelector("a")?.getAttribute("href"), "https://example.org/");
		assert.ok(body.querySelector("hr"));
		assert.ok(!body.querySelector("img,[style]"));
	}
});
it("connects a mailbox, hides settings for readers and previews only selected attachments", async () => {
	const ready = standInValue(true);
	let configured = false;
	let refreshes = 0;
	const grouping: boolean[] = [];
	const requested: number[] = [];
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
					status: async () => ({
						...readOnly,
						app: id,
						microsoft: false,
						clientReady: false,
						host: configured ? "local" : "",
						port: 993,
						user: configured ? "user" : "",
						email: configured ? "team@example.org" : "",
						minutes: 5,
						phase: "",
						last: configured ? "2026-01-01T00:00:00Z" : "",
						attempt: "",
						error: "",
						available: configured,
					}),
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
					googleRegistrations: unexpected,
					startSignIn: async () => {
						throw new Error("Unexpected sign-in");
					},
					finishSignIn: async () => ({ error: "" }),
					configure: async (args) => {
						assert.equal(args.minutes, 5);
						assert.equal(args.user, "user");
						assert.equal(args.email, "team@example.org");
						configured = true;
						return { error: "" };
					},
					refresh: async () => {
						refreshes++;
						return { error: "" };
					},
					run: async () => ({ output: "", error: "" }),
					folders: async () => ({
						folders: [
							{ name: "Inbox", unread: 1, total: 42 },
							{ name: "Accounting/2026", unread: 0, total: 0 },
							{ name: "Sent", unread: 0, total: 1 },
							{ name: "Inbox/Receipts/2026", unread: 0, total: 3 },
							{ name: "Inbox/Receipts", unread: 2, total: 5 },
						],
						error: "",
					}),
					list: async ({ threads, folder, offset }) => {
						grouping.push(threads);
						if (!folder)
							return {
								total: 85,
								more: offset + 40 < 85,
								error: "",
								rows: Array.from({ length: Math.min(40, 85 - offset) }, (_, i) => ({
									id: String(offset + i),
									date: 1,
									subject: `Mail ${offset + i + 1}`,
									from: "Sender",
									count: 1,
									unread: false,
									attachment: false,
								})),
							};
						return {
							rows: [
								{
									id: "1",
									date: 1,
									subject: "A subject",
									from: "Sender",
									...(folder === "Sent" && { recipients: { to: "Ann, Pat", cc: "Chris" } }),
									count: 1,
									unread: true,
									attachment: true,
								},
							],
							total: 1,
							more: false,
							error: "",
						};
					},
					listDrafts: async () => ({ drafts: [], error: "" }),
					loadDraft: unexpected,
					saveDraft: unexpected,
					discardDraft: unexpected,
					replyReferences: async () => ({ references: [], error: "" }),
					openMail: async () => ({
						letters: [
							{
								id: "1",
								date: 1,
								subject: "A subject",
								from: "Sender",
								to: "Ann",
								cc: "",
								plain: "Message contents",
								html: "<p>Formatted contents</p>",
								files: [
									{ part: 2, name: "list.csv", size: 21 },
									{ part: 3, name: "invoice.HTML", size: 0 },
									{ part: 4, name: "archive.zip", size: 3 },
									{ part: 5, name: "notes.md", size: 0 },
									{ part: 6, name: "photo.png", size: 34 },
								],
							},
						],
						error: "",
					}),
					download: async ({ id, part }) => {
						assert.equal(id, "1");
						requested.push(part);
						const data =
							part === 2
								? "Widget,2"
								: part === 3
									? '<b>Invoice</b><img src="https://evil.invalid/"><script>bad()</script>'
									: "# Proof\n![tracking](https://evil.invalid/)";
						return { content: new TextEncoder().encode(data), error: "" };
					},
				})),
			],
			builtIns: ["things", "transcript", "mentions", "preferences", "files"],
			facets: [{ name: "catherder.imap-mailboxes", facet: web }],
			address: `/w/${pi}/t/${id}?view=${Reader}`,
		},
		context,
	);
	try {
		page.render(<Page />);
		const screen = page.screen;
		const type = await screen.findByLabelText("Account type");
		assert.ok(!screen.queryByLabelText("Enable organizing"));
		await page.user.selectOptions(type, "microsoft");
		await screen.findByText(/A Pi administrator/);
		assert.equal(screen.queryByLabelText("Password or app password"), null);
		await page.user.selectOptions(type, "password");
		await page.user.type(await screen.findByLabelText("IMAP server"), "local");
		await page.user.type(screen.getByLabelText("Username"), "user");
		await page.user.type(screen.getByLabelText("Email address"), "team@example.org");
		await page.user.type(screen.getByLabelText("Password or app password"), "sample");
		await page.user.click(screen.getByText("Connect and sync"));
		await screen.findByText("team@example.org");
		await screen.findByText(/A subject/);
		const folders = screen.getByLabelText("Folders · Inbox");
		assert.equal(folders.querySelector("span")?.textContent, "Inbox");
		assert.equal(folders.closest("header")?.querySelector("button"), folders);
		assert.equal(
			screen.getByText("team@example.org").parentElement?.nextElementSibling,
			screen.getByLabelText("Refresh"),
		);
		await page.user.click(folders);
		const popup = await screen.findByLabelText("Mail folders");
		const inboxRow = within(popup).getByRole("button", { name: "Inbox · 1 unread · 42 total" });
		assert.equal(inboxRow.querySelector("b")?.textContent, "1");
		assert.match(inboxRow.textContent ?? "", /1\s*\/\s*42$/);
		const sentRow = within(popup).getByRole("button", { name: "Sent · 0 unread · 1 total" });
		assert.equal(sentRow.querySelector("b"), null);
		assert.equal(sentRow.lastElementChild?.textContent, "1");
		assert.ok(!within(popup).queryByText("Receipts"));
		await page.user.click(within(popup).getByLabelText("Expand all folders"));
		const receipts = within(popup).getByRole("button", { name: "Inbox/Receipts · 2 unread · 5 total" });
		assert.equal(inboxRow.parentElement?.nextElementSibling, receipts.parentElement);
		assert.equal(receipts.firstElementChild?.textContent, "Receipts");
		assert.equal(receipts.parentElement?.style.paddingInlineStart, "min(16px, 35%)");
		const year = within(popup).getByRole("button", { name: "Inbox/Receipts/2026 · 0 unread · 3 total" });
		assert.equal(receipts.parentElement?.nextElementSibling, year.parentElement);
		assert.equal(year.firstElementChild?.textContent, "2026");
		assert.equal(year.parentElement?.style.paddingInlineStart, "min(32px, 35%)");
		assert.ok(within(popup).getByText("Accounting/2026"));
		await page.user.click(within(popup).getByLabelText("Collapse Inbox/Receipts"));
		assert.ok(!year.isConnected);
		assert.equal(document.activeElement, receipts);
		await page.user.keyboard("{ArrowLeft}{ArrowLeft}");
		assert.equal(document.activeElement, inboxRow);
		assert.ok(!receipts.isConnected);
		assert.equal(folders.querySelector("span")?.textContent, "Inbox");
		await page.user.keyboard("{ArrowRight}{ArrowRight}");
		assert.equal(document.activeElement, within(popup).getByText("Receipts").closest("button"));
		assert.ok(within(popup).getByLabelText("Expand Inbox/Receipts"));
		assert.equal(document.activeElement?.getAttribute("aria-pressed"), "true");
		assert.ok(screen.getByLabelText("Folders · Inbox/Receipts"));
		assert.ok(!within(popup).queryByText("2026"));
		await page.user.keyboard("{ArrowRight}");
		await page.user.click(within(popup).getByLabelText("Collapse all folders"));
		assert.ok(!within(popup).queryByText("Receipts"));
		await page.user.click(within(popup).getByLabelText("Expand all folders"));
		assert.ok(within(popup).getByText("2026"));
		within(popup).getByText("Receipts").closest("button")!.focus();
		await page.user.keyboard("{Enter}");
		await page.user.click(await screen.findByLabelText("Folders · Inbox/Receipts"));
		await page.user.click(within(await screen.findByLabelText("Mail folders")).getByText("All mail"));
		await screen.findByLabelText("Folders · All mail");
		await waitFor(() => assert.ok(!screen.queryByLabelText("Mail folders")));
		await screen.findByText("1–40 of 85");
		const pager = within(screen.getByLabelText("Mail pages"));
		const button = (name: string) => pager.getByRole("button", { name: `${name} page` }) as HTMLButtonElement;
		assert.ok(button("First").disabled && button("Previous").disabled);
		await page.user.click(button("Last"));
		await pager.findByText("81–85 of 85");
		assert.ok(screen.getByText("Mail 85"));
		assert.ok(button("Last").disabled && button("Next").disabled);
		await page.user.click(button("Previous"));
		await pager.findByText("41–80 of 85");
		await page.user.click(button("First"));
		await pager.findByText("1–40 of 85");
		await page.user.click(button("Next"));
		await pager.findByText("41–80 of 85");
		await page.user.click(folders);
		await page.user.click(within(await screen.findByLabelText("Mail folders")).getByText("Sent"));
		const sent = await screen.findByText("To: Ann, Pat · Cc: Chris");
		assert.equal(sent.closest("button")?.title, "To: Ann, Pat · Cc: Chris — A subject");
		assert.equal(screen.queryByText("Sender"), null);
		assert.equal(grouping[0], false);
		assert.equal(screen.getByText("Messages").getAttribute("aria-pressed"), "true");
		await page.user.click(screen.getByText("Threads"));
		await waitFor(() => assert.equal(grouping.at(-1), true));
		assert.equal(screen.getByText("Threads").getAttribute("aria-pressed"), "true");
		await page.user.click(screen.getByText("Messages"));
		await waitFor(() => assert.equal(grouping.at(-1), false));
		await page.user.click(screen.getByLabelText("Refresh"));
		await waitFor(() => assert.equal(refreshes, 1));
		await page.user.click(screen.getByLabelText("Settings"));
		assert.equal((screen.getByLabelText("Email address") as HTMLInputElement).value, "team@example.org");
		assert.equal((screen.getByLabelText("Username") as HTMLInputElement).value, "user");
		await page.user.click(screen.getByLabelText("Back to mail"));
		await page.user.click(await screen.findByText(/A subject/));
		const contents = await screen.findByTitle("Formatted message · remote content blocked");
		const listButton = screen.getByLabelText("List only");
		const row = screen
			.getAllByText(/A subject/)
			.find((el) => el.closest("button"))
			?.closest("button");
		const timestamp = row?.querySelector("time");
		assert.equal(timestamp?.dateTime, new Date(1000).toISOString());
		assert.equal(
			timestamp?.querySelector("br")?.nextSibling?.textContent,
			new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit" }).format(new Date(1000)),
		);
		assert.equal(screen.getByLabelText("Resize message list").getAttribute("aria-orientation"), "vertical");
		await page.user.click(listButton);
		assert.equal(listButton.getAttribute("aria-pressed"), "true");
		assert.equal(screen.queryByLabelText("Resize message list"), null);
		assert.equal(row?.getAttribute("aria-pressed"), "true");
		await page.user.click(screen.getByLabelText("Reader only"));
		assert.equal(screen.getByLabelText("Reader only").getAttribute("aria-pressed"), "true");
		await page.user.click(screen.getByLabelText("Split view"));
		assert.ok(screen.getByLabelText("Resize message list"));
		assert.equal(screen.getByTitle("Formatted message · remote content blocked"), contents);
		const frame = await screen.findByTitle("Formatted message · remote content blocked");
		assert.equal(frame.getAttribute("sandbox"), sandbox);
		assert.equal(frame.getAttribute("src"), `${framePath}/local`);
		await page.user.click(screen.getByText("Plain text"));
		assert.equal(frame.isConnected, false);
		page.behavior.setTicks(id, ["read"]);
		await screen.findByText("Message contents");
		await waitFor(() => assert.ok(!screen.queryByLabelText("Settings")));
		assert.ok(!screen.queryByLabelText("Refresh"));
		assert.deepEqual(requested, []);
		await page.user.click(screen.getByLabelText("Preview list.csv"));
		await screen.findByText("Widget,2");
		assert.deepEqual(requested, [2]);
		assert.ok(!screen.queryByRole("dialog"));
		await page.user.click(screen.getByLabelText("Expand preview"));
		await screen.findByRole("dialog");
		assert.match(screen.getByRole("dialog").textContent ?? "", /Widget,2/);
		assert.deepEqual(requested, [2]);
		await page.user.click(screen.getByLabelText("Next attachment"));
		const attachment = await screen.findByTitle("Attachment · remote content blocked");
		assert.equal(attachment.getAttribute("sandbox"), "");
		assert.match(attachment.getAttribute("srcdoc") ?? "", /<b>Invoice<\/b>/);
		assert.doesNotMatch(attachment.getAttribute("srcdoc") ?? "", /evil|script/);
		await page.user.click(screen.getByLabelText("Next attachment"));
		await screen.findByText(/Preview unavailable/);
		assert.deepEqual(requested, [2, 3]);
		await page.user.keyboard("{ArrowRight}");
		await screen.findByText("Proof");
		assert.equal(screen.getByRole("dialog").querySelector("img"), null);
		const realFetch = globalThis.fetch;
		const realCreate = URL.createObjectURL,
			realRevoke = URL.revokeObjectURL;
		const released: string[] = [];
		try {
			URL.createObjectURL = () => "blob:preview";
			URL.revokeObjectURL = (url) => released.push(url);
			globalThis.fetch = async () => {
				throw new TypeError("NetworkError when attempting to fetch resource.");
			};
			await page.user.click(screen.getByLabelText("Next attachment"));
			const img = await screen.findByAltText("photo.png");
			assert.equal(img.getAttribute("src"), "blob:preview");
			await page.user.click(screen.getByLabelText("Zoom image"));
			await screen.findByLabelText("Fit image");
			await page.user.keyboard("{Escape}");
			await waitFor(() => assert.ok(released.includes("blob:preview")));
			await screen.findByLabelText("Expand preview");
			await page.user.click(screen.getByLabelText("Close preview"));
		} finally {
			globalThis.fetch = realFetch;
			URL.createObjectURL = realCreate;
			URL.revokeObjectURL = realRevoke;
		}
		await waitFor(() => assert.ok(!screen.queryByRole("dialog")));
		assert.deepEqual(requested, [2, 3, 5, 6]);
		assert.deepEqual(page.errors, []);
	} finally {
		await page.close(context);
	}
});
it("only admins can store the Microsoft app, and the secret field clears immediately", async () => {
	const app = ids.thing("client", MicrosoftApp);
	const client = standInValue<string>("");
	const clientId = "12345678-1234-4123-8123-123456789012";
	const page = await pageStandIns(
		{
			tree: {
				workspace: pi,
				kind: ids.kind("pi.things.pi"),
				name: "Root",
				things: [{ thing: app, kind: MicrosoftApp.name, name: "Sign-in", ticks: ["read", "manage"] }],
			},
			serve: [
				standIn(MicrosoftApp, ({ self }) => ({
					client: () => client.watch(self),
					startCheck: async () => "check" as AttemptId,
					setClient: async ({ id, secret, attempt }) => {
						assert.equal(attempt, "check");
						assert.equal(id, clientId);
						assert.equal(new TextDecoder().decode(secret), "synthetic");
						client.set(id);
						return { error: "" };
					},
				})),
			],
			builtIns: ["things", "transcript", "mentions", "preferences", "files"],
			facets: [
				{ name: "catherder.imap-mailboxes", facet: web },
				{
					name: "pi.auth",
					facet: defineFacet((_host, self) => {
						self.contribute(Components, [
							componentOf(SignInForm, ({ forThing, label, onDone }) => (
								<button type="button" onClick={async () => onDone(await forThing!.start("oauth", context))}>
									{label}
								</button>
							)),
						]);
					}),
				},
			],
			address: `/w/${pi}/t/${app}`,
		},
		context,
	);
	function Setup() {
		const links = useLinks();
		return (
			<>
				<button
					type="button"
					onClick={() => links.open({ kind: "thing", workspace: pi, thing: app }, { kind: "settings" })}
				>
					Open app
				</button>
				<Page />
			</>
		);
	}
	try {
		page.render(<Setup />);
		const { screen, user } = page;
		await user.click(await screen.findByText("Open app"));
		const secret = (await screen.findByLabelText("Client secret Value")) as HTMLInputElement;
		assert.equal(secret.type, "password");
		await user.type(screen.getByLabelText("Application (client) ID"), clientId);
		await user.type(secret, clientId);
		await screen.findByText(/looks like a Secret ID/);
		assert.ok((screen.getByText("Verify and save with Microsoft") as HTMLButtonElement).disabled);
		await user.clear(secret);
		await user.type(secret, "masked***");
		await screen.findByText(/masked secret/);
		await user.clear(secret);
		await user.type(secret, "synthetic");
		await user.click(screen.getByText("Verify and save with Microsoft"));
		await screen.findByText(/Saved in Pi Secrets/);
		assert.equal(secret.value, "");
		page.behavior.setTicks(app, ["read"]);
		await waitFor(() => assert.ok(!screen.queryByLabelText("Client secret Value")));
		assert.deepEqual(page.errors, []);
	} finally {
		await page.close(context);
	}
});

it("shows the real import stage without claiming a download percentage", async () => {
	const status = {
		...readOnly,
		app: id,
		microsoft: true,
		clientReady: true,
		host: "example.invalid",
		port: 993,
		user: "test@example.invalid",
		minutes: 5,
		phase: "Downloading",
		last: "",
		attempt: "",
		error: "",
		available: false,
		progress: { seconds: 124, quiet: 92, downloaded: 123, folders: 4, measured: true, processed: 0, total: 0 },
	};
	const page = await pageStandIns(
		{ tree: { workspace: pi, kind: ids.kind("pi.things.pi"), name: "Root", things: [] } },
		context,
	);
	try {
		page.render(<ImportView status={status} />);
		const { screen } = page;
		assert.ok(await screen.findByText(/2m 4s elapsed/));
		assert.ok(screen.getByText(/123 messages on Pi · 4 folders/));
		assert.ok(screen.getByText(/No new count/));
		assert.ok(!screen.getByRole("progressbar").hasAttribute("value"));
		page.render(
			<ImportView
				status={{
					...status,
					phase: "Indexing",
					progress: { ...status.progress, quiet: 0, processed: 56, total: 123 },
				}}
			/>,
		);
		assert.ok(await screen.findByText(/56 of 123 files processed/));
		assert.equal(screen.getByRole("progressbar").getAttribute("value"), "56");
		assert.ok(!screen.queryByText(/No new count/));
	} finally {
		await page.close(context);
	}
});

it("opts in separately, moves explicit folder copies and keeps changes visible through failed refreshes", async () => {
	const ready = standInValue(true);
	const status = {
		...readOnly,
		changes: [] as Change[],
		progress: undefined as Progress | undefined,
		app: id,
		microsoft: false,
		clientReady: false,
		host: "example.invalid",
		port: 993,
		user: "mail@example.invalid",
		minutes: 0,
		phase: "",
		last: "2026-01-01T00:00:00Z",
		attempt: "",
		error: "",
		available: true,
	};
	const names = ["Inbox", "Papirkurv"];
	const inbox = ["first", "second", "third"];
	function edited(change: Change) {
		status.revision++;
		status.changes.push(change);
		return { error: "", changed: change.count, pending: status.changes.reduce((n, c) => n + c.count, 0), failed: [] };
	}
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
					status: async () => ({ ...status, changes: [...status.changes] }),
					configure: unexpected,
					googleRegistrations: unexpected,
					startSignIn: unexpected,
					finishSignIn: unexpected,
					run: unexpected,
					listDrafts: async () => ({ drafts: [], error: "" }),
					loadDraft: unexpected,
					saveDraft: unexpected,
					discardDraft: unexpected,
					replyReferences: async () => ({ references: [], error: "" }),
					openMail: async ({ id }) => ({
						error: "",
						letters: [
							{
								id,
								date: 2,
								subject: id,
								from: "Sender",
								to: "Team",
								cc: "",
								plain: "Selected message body",
								html: "",
								files: [],
							},
						],
					}),
					download: unexpected,
					folders: async () => ({ error: "", folders: names.map((name) => ({ name, unread: 0, total: 3 })) }),
					list: async () => ({
						error: "",
						total: inbox.length,
						more: false,
						rows: inbox.map((id) => ({
							id,
							date: 2,
							subject: id,
							from: "Sender",
							count: 1,
							unread: true,
							attachment: false,
						})),
					}),
					shareDraft: unexpected,
					setAgentDrafts: unexpected,
					agentListDrafts: unexpected,
					agentGetDraft: unexpected,
					agentCreateDraft: unexpected,
					agentReplyDraft: unexpected,
					agentUpdateDraft: unexpected,
					setDrafts: unexpected,
					setOrganizing: async ({ enabled, trashFolder }) => {
						status.organizing = enabled;
						status.trashFolder = trashFolder;
						return { error: "" };
					},
					create_folder: async ({ folder }) => {
						names.push(folder);
						return edited({ action: "create_folder", from: "", to: folder, count: 1 });
					},
					move: async (args) => {
						assert.deepEqual(args, {
							from: "Inbox",
							to: "Accounting/2026",
							messages: ["first", "second", "third"],
						});
						inbox.splice(0, 2);
						return {
							...edited({ action: "move", from: args.from, to: args.to, count: 2 }),
							failed: [{ id: "third", error: "Ambiguous copy" }],
						};
					},
					move_folder: unexpected,
					mark_read: unexpected,
					trash: async (args) => {
						assert.deepEqual(args, { from: "Inbox", messages: ["third"] });
						inbox.pop();
						return edited({ action: "trash", from: args.from, to: status.trashFolder, count: 1 });
					},
					refresh: async () => {
						if (status.error) {
							status.changes = [];
							status.error = "";
							status.last = "2026-01-02T00:00:00Z";
						} else status.phase = "Syncing";
						return { error: "" };
					},
				})),
			],
			builtIns: ["things", "transcript", "mentions", "preferences", "files"],
			facets: [{ name: "catherder.imap-mailboxes", facet: web }],
			address: `/w/${pi}/t/${id}?view=${Reader}`,
		},
		context,
	);
	try {
		// At 840px the old layout offered only the popover, with no way to restore the sidebar.
		window.ResizeObserver = class extends ResizeObserver {
			private resize: ResizeObserverCallback;
			constructor(resize: ResizeObserverCallback) {
				super(resize);
				this.resize = resize;
			}
			override observe(target: Element) {
				if (target.hasAttribute("data-docked"))
					this.resize([{ target, contentRect: new DOMRect(0, 0, 840, 600) } as ResizeObserverEntry], this);
			}
		};
		page.render(<Page />);
		const { screen, user } = page;
		await screen.findByText("first");
		await screen.findByLabelText("Unpin folder sidebar");
		const grip = screen.getByLabelText("Resize folder sidebar");
		const width = Number(grip.getAttribute("aria-valuenow"));
		grip.focus();
		await user.keyboard("{ArrowRight}");
		assert.equal(Number(grip.getAttribute("aria-valuenow")), width + 16);
		fireEvent.doubleClick(grip);
		await waitFor(() => assert.equal(Number(grip.getAttribute("aria-valuenow")), width));
		assert.equal(screen.getByText("first").closest("button")?.draggable, false);
		assert.ok(!screen.queryByText("New folder"));
		assert.ok(!screen.queryByRole("checkbox"));
		await user.click(screen.getByLabelText("Settings"));
		assert.ok(screen.getByText(/Editor access or higher/));
		await user.click(screen.getByLabelText("Enable organizing"));
		const trash = screen.getByLabelText("Trash folder");
		assert.equal((trash as HTMLSelectElement).value, "");
		await user.selectOptions(trash, "Papirkurv");
		await user.click(screen.getByText("Save organizing settings"));
		await screen.findByLabelText("Select first");
		assert.equal(status.trashFolder, "Papirkurv");
		page.behavior.setTicks(id, ["read"]);
		await waitFor(() => assert.ok(!screen.queryByText("New folder")));
		assert.ok(!screen.queryByRole("checkbox"));
		page.behavior.setTicks(id, ["read", "organize"]);
		const list = within(await screen.findByLabelText("Folders"));
		await user.click(await list.findByText("New folder"));
		assert.equal(document.activeElement, list.getByLabelText("Folder name"));
		await user.click(list.getByText("Cancel"));
		await user.click(screen.getByLabelText("Unpin folder sidebar"));
		assert.ok(!screen.queryByLabelText("Folders"));
		assert.ok(!screen.queryByText("New folder"));
		await user.click(screen.getByLabelText("Folders · Inbox"));
		const menu = within(await screen.findByLabelText("Mail folders"));
		await user.click(menu.getByText("New folder"));
		assert.ok(!screen.queryByLabelText("Settings"));
		assert.ok(!screen.queryByLabelText("Refresh"));
		await user.type(screen.getByLabelText("Folder name"), "Accounting/2026");
		await user.click(screen.getByText("Create"));
		await screen.findByLabelText("1 pending change");
		await menu.findByText("Accounting/2026");
		await user.keyboard("{Escape}");
		await waitFor(() => assert.ok(!screen.queryByLabelText("Mail folders")));
		await user.click(screen.getByLabelText("Pin folder sidebar"));
		const pinned = await screen.findByLabelText("Folders");
		assert.ok(within(pinned).getByText("Accounting/2026"));
		await user.click(await screen.findByLabelText("Select first"));
		await user.click(screen.getByText("Threads"));
		await screen.findByText(/choose a specific folder/);
		assert.ok(!screen.queryByLabelText("Move to"));
		assert.ok(!screen.queryByRole("checkbox"));
		await user.click(screen.getByText("Messages"));
		await user.click(screen.getByLabelText("Folders · Inbox"));
		await user.click(within(await screen.findByLabelText("Mail folders")).getByText("All mail"));
		await screen.findByText(/choose a specific folder/);
		assert.ok(screen.getByLabelText("Unpin folder sidebar"));
		assert.ok(pinned.isConnected);
		assert.ok(!screen.queryByText("Move to Trash"));
		await user.click(screen.getByLabelText("Folders · All mail"));
		await user.click(within(await screen.findByLabelText("Mail folders")).getByText("Inbox"));
		await user.type(screen.getByLabelText("Notmuch search"), "from:sender{Enter}");
		await screen.findByText("0 selected");
		for (const name of inbox) await user.click(await screen.findByLabelText(`Select ${name}`));
		await user.selectOptions(screen.getByLabelText("Move to"), "Accounting/2026");
		await user.click(screen.getByText("Move"));
		await user.click(await screen.findByText("2 moved · 1 failed"));
		await screen.findByText("third: Ambiguous copy");
		assert.ok(((await screen.findByLabelText("Select third")) as HTMLInputElement).checked);
		assert.ok(!screen.queryByLabelText("Select first"));
		await user.click(screen.getByLabelText("List only"));
		await user.click(screen.getByText("third"));
		await screen.findByText("Selected message body");
		assert.ok(screen.getByText("Current message"));
		await user.keyboard("{Escape}");
		assert.ok(document.activeElement === screen.getByLabelText("Select third").parentElement?.nextElementSibling);
		assert.equal(screen.getByLabelText("List only").getAttribute("aria-pressed"), "true");
		await user.keyboard("{Enter}");
		assert.ok(screen.getByText("Current message"));
		await user.click(screen.getByLabelText("Move to Trash"));
		await screen.findByText(/No messages match/);
		await user.click(await screen.findByLabelText("4 pending changes"));
		const summary = within(screen.getByLabelText("Pending changes"));
		assert.ok(summary.getByText(/Last synced/));
		assert.ok(summary.getByText(/administrator can refresh/));
		assert.ok(summary.getByText("Created folder: Accounting/2026 × 1"));
		assert.ok(summary.getByText("Move: Inbox → Accounting/2026 × 2"));
		assert.ok(summary.getByText("Trash: Inbox → Papirkurv × 1"));
		page.behavior.setTicks(id, ["read", "organize", "manage"]);
		await user.click(await screen.findByLabelText("Refresh"));
		const syncing = await screen.findByLabelText("Syncing 4 changes");
		assert.equal(syncing.textContent, "4 syncing");
		assert.ok(screen.getByText("Syncing local changes"));
		status.progress = {
			seconds: 125,
			quiet: 0,
			measured: false,
			processed: 0,
			total: 0,
			folders: 0,
			downloaded: 0,
			transfer: { stage: "Updating flags", flags: 2, uploaded: 0, received: 0, boxes: 1 },
		};
		await screen.findByText("2 flags syncing", {}, { timeout: 3000 });
		assert.ok(screen.getByText(/Updating flags · 2m 5s elapsed/));
		assert.ok(!screen.queryByRole("progressbar"));
		status.progress = {
			...status.progress,
			quiet: 91,
			transfer: { stage: "Uploading", flags: 3, uploaded: 2, received: 0, boxes: 2 },
		};
		const meter = await screen.findByLabelText("Estimated upload progress", {}, { timeout: 3000 });
		assert.equal(meter.getAttribute("value"), "2");
		assert.equal(meter.getAttribute("max"), "3"); // No extra upload for folder creation or flags.
		assert.equal(syncing.textContent, "2/3 syncing · 67%");
		assert.ok(screen.getByText(/No new count for 1m 31s/));
		status.phase = "";
		status.progress = undefined;
		status.error = "Sync interrupted";
		await screen.findByText("Sync interrupted", {}, { timeout: 3000 });
		assert.ok(screen.getByLabelText("4 pending changes"));
		await user.click(screen.getByLabelText("Settings"));
		assert.ok((screen.getByLabelText("Enable organizing") as HTMLInputElement).disabled);
		await user.click(screen.getByLabelText("Refresh"));
		await waitFor(() => assert.ok(!screen.queryByLabelText("4 pending changes")));
		assert.ok(!(screen.getByLabelText("Enable organizing") as HTMLInputElement).disabled);
		assert.deepEqual(page.errors, []);
	} finally {
		await page.close(context);
	}
});

function draftFixture() {
	const drafts = new Map<string, { revision: number; draft: Draft }>();
	const state = {
		sync: undefined as DraftState | undefined,
		agents: false,
		version: 0,
		shared: new Set<string>(),
		error: "",
		saved: 0,
		loads: 0,
		wait: undefined as Promise<void> | undefined,
	};
	const api = {
		listDrafts: async () => ({
			drafts: Array.from(drafts, ([id, { revision, draft }]) => ({
				id,
				revision,
				shared: state.shared.has(id) || undefined,
				updated: 1000,
				state: state.sync,
				subject: draft.subject,
				to: draft.to,
			})),
			error: "",
		}),
		loadDraft: async ({ id }: { id: string }) => {
			state.loads++;
			return drafts.has(id)
				? { ...drafts.get(id)!, shared: state.shared.has(id) || undefined, state: state.sync, error: "" }
				: { revision: 0, error: "Draft not found." };
		},
		saveDraft: async ({ id, draft, revision }: { id: string; revision: number; draft: Draft }) => {
			state.saved++;
			await state.wait;
			if (state.error) return { error: state.error, revision };
			if (revision !== (drafts.get(id)?.revision ?? 0)) return { error: "Draft changed elsewhere.", revision };
			drafts.set(id, { draft, revision: revision + 1 });
			return { revision: revision + 1, shared: state.shared.has(id) || undefined, state: state.sync, error: "" };
		},
		shareDraft: async ({ id, revision, shared }: { id: string; revision: number; shared: boolean }) => {
			assert.equal(revision, drafts.get(id)?.revision);
			assert.ok(state.agents);
			if (shared) state.shared.add(id);
			else state.shared.delete(id);
			state.version++;
			return { error: "" };
		},
		discardDraft: async ({ id, revision }: { id: string; revision: number }) => {
			assert.equal(revision, drafts.get(id)?.revision);
			drafts.delete(id);
			return { error: "" };
		},
	};
	return { api, drafts, state };
}
async function editablePage(
	address = `/w/${pi}/t/${id}?view=${Reader}`,
	storage?: Record<string, string>,
	local = draftFixture(),
	draftFolder?: string,
	syncEnabled = false,
) {
	const ready = standInValue(true);
	let revision = 0;
	let inbox = Array.from({ length: 42 }, (_, i) => `Item ${i + 1}`);
	let names = ["Inbox", "Sent", "Work", "Work/Reports", "Travel", "Trash"];
	if (draftFolder) names.push(draftFolder);
	const moves: { from: string; parent: string }[] = [];
	const seen: string[] = [];
	const calls: { from: string; to: string; messages: string[] }[] = [];
	const page = await pageStandIns(
		{
			tree: {
				workspace: pi,
				kind: ids.kind("pi.things.pi"),
				name: "Root",
				things: [{ thing: id, kind: Mailbox.name, name: "Mail", ticks: ["read", "organize", "compose"] }],
			},
			serve: [
				standIn(Mailbox, ({ self }) => ({
					ready: () => ready.watch(self),
					status: async () => ({
						...readOnly,
						agentDrafts: local.state.agents,
						draftVersion: local.state.version,
						draftFolder: syncEnabled ? draftFolder : undefined,
						organizing: true,
						trashFolder: "Trash",
						revision,
						app: id,
						microsoft: false,
						clientReady: false,
						host: "example.invalid",
						port: 993,
						user: "mail@example.invalid",
						minutes: 0,
						phase: "",
						last: "2026-01-01T00:00:00Z",
						attempt: "",
						error: "",
						available: true,
					}),
					configure: unexpected,
					googleRegistrations: unexpected,
					startSignIn: unexpected,
					finishSignIn: unexpected,
					run: unexpected,
					download: unexpected,
					move_folder: async (args) => {
						moves.push(args);
						const to = `${args.parent}/${args.from.split("/").at(-1)}`;
						names = names.map((n) => (n === args.from ? to : n));
						revision++;
						return { error: "", to };
					},
					mark_read: async ({ messages }) => {
						seen.push(...messages);
						return { changed: messages.length, failed: [], pending: 1, error: "" };
					},
					trash: unexpected,
					create_folder: async ({ folder }) => {
						names.push(folder);
						revision++;
						return { changed: 1, failed: [], pending: 1, error: "" };
					},

					setAgentDrafts: unexpected,
					agentListDrafts: unexpected,
					agentGetDraft: unexpected,
					agentCreateDraft: unexpected,
					agentReplyDraft: unexpected,
					agentUpdateDraft: unexpected,
					setDrafts: unexpected,
					setOrganizing: unexpected,
					refresh: unexpected,
					...local.api,
					replyReferences: async () => ({ references: [], error: "" }),
					openMail: async ({ id }) => ({
						error: "",
						letters: [
							{
								id,
								unread: true,
								date: 1,
								subject: "Reading",
								from: "Sender",
								to: "Me",
								cc: "",
								plain: `Body ${id}`,
								html:
									id === "Item 4"
										? `<table><tr><td><table><tr><td>&nbsp;</td></tr></table>
                                        <h2>Header</h2><p><strong>Bold</strong><span style="font-style:italic">Styled</span></p><ul><li>One</li></ul><table><tr><th>Qty</th><td>12</td></tr></table><a href="https://example.org/">Link</a><a href="javascript:alert(1)">Bad</a><script>ignore()</script><img src="https://evil.invalid/"></td></tr></table>`
										: "",
								files: [],
							},
						],
					}),
					folders: async () => ({
						error: "",
						folders: names.map((name) => ({ name, unread: 0, total: 0 })),
					}),
					list: async ({ offset }) => ({
						error: "",
						more: inbox.length > offset + 40,
						total: inbox.length,
						rows: inbox.slice(offset, offset + 40).map((id) => ({
							id,
							date: 1,
							subject: id,
							from: "Sender",
							count: 1,
							unread: false,
							attachment: false,
						})),
					}),
					move: async (args) => {
						calls.push(args);
						inbox = inbox.filter((i) => !args.messages.includes(i));
						revision++;
						return { changed: args.messages.length, failed: [], pending: 1, error: "" };
					},
				})),
			],
			builtIns: ["things", "transcript", "mentions", "preferences", "files"],
			facets: [{ name: "catherder.imap-mailboxes", facet: web }],
			address,
			storage,
		},
		context,
	);
	return { page, calls, moves, seen, ...local };
}
it("selects by page and range and drops only this list's dragged messages", async () => {
	const { page, calls } = await editablePage();
	try {
		page.render(<Page />);
		const { screen, user } = page;
		await screen.findByText("1–40 of 42");
		const box = (i: number) => screen.getByLabelText(`Select Item ${i}`) as HTMLInputElement;
		const row = (i: number) => screen.getByText(`Item ${i}`).closest("button")!;
		const master = screen.getByLabelText("Select all messages on this page") as HTMLInputElement;
		await user.click(box(2));
		assert.ok(master.indeterminate);
		box(5).focus();
		fireEvent.click(box(5), { shiftKey: true });
		await screen.findByText("4 selected");
		assert.ok(!box(1).checked && box(3).checked && box(4).checked);
		await user.keyboard("{Shift>}{ArrowUp}{/Shift}");
		assert.ok(document.activeElement === row(4));
		assert.ok(!box(5).checked && box(4).checked);
		await user.keyboard("{Control>}{ArrowDown}{/Control} ");
		assert.ok(box(5).checked);
		await user.keyboard("{Escape}");
		assert.ok(!master.indeterminate && !master.checked);
		fireEvent.click(row(3), { ctrlKey: true });
		await screen.findByText("1 selected");
		fireEvent.click(row(1), { shiftKey: true });
		await screen.findByText("3 selected");
		fireEvent.click(row(2), { metaKey: true });
		await screen.findByText("2 selected");
		assert.ok(!box(2).checked && box(3).checked && box(1).checked);
		assert.equal(row(1).getAttribute("aria-pressed"), "false");
		row(1).focus();
		await user.keyboard("m");
		assert.ok(document.activeElement === screen.getByLabelText("Move to"));
		await user.keyboard("{Escape}");
		assert.ok(document.activeElement === row(1));
		await user.click(screen.getByLabelText("Clear selection"));
		await user.click(master);
		assert.ok(master.checked && box(40).checked);
		await user.click(master);
		assert.ok(!master.checked && !box(40).checked);
		row(1).focus();
		await user.keyboard("{Shift>}{End}{/Shift}");
		await screen.findByText("40 selected");
		assert.ok(document.activeElement === row(40));
		await user.keyboard("{Shift>}{Home}{/Shift}");
		await screen.findByText("1 selected");
		await user.keyboard("{Control>}a{/Control}");
		await screen.findByText("40 selected");
		await user.click(screen.getByLabelText("Next page"));
		await screen.findByText("41–42 of 42");
		assert.ok(!box(41).checked && !master.checked);
		await user.click(box(41));
		await user.click(screen.getByLabelText("Previous page"));
		await screen.findByText("1–40 of 42");
		assert.ok(!master.indeterminate);
		await user.click(box(1));
		await user.click(box(3));
		function drag(i: number) {
			const data = new Map<string, string>();
			const dataTransfer = {
				get types() {
					return [...data.keys()];
				},
				setData: (key: string, value: string) => data.set(key, value),
				getData: (key: string) => data.get(key),
				setDragImage: () => {},
				dropEffect: "none",
			};
			fireEvent.dragStart(row(i), { dataTransfer });
			assert.equal(data.size, 1);
			assert.doesNotMatch([...data.values()][0], /Item/);
			return { dataTransfer };
		}
		// Use the unpinned popover, as on a narrow pane.
		const pin = screen.queryByLabelText("Unpin folder sidebar");
		if (pin) await user.click(pin);
		const trigger = screen.getByLabelText("Folders · Inbox");
		await user.click(trigger);
		assert.ok(await screen.findByLabelText("Expand Work"));
		await user.keyboard("{Escape}");
		await waitFor(() => assert.ok(!screen.queryByLabelText("Mail folders")));
		const first = drag(1);
		await screen.findByText("Drop on a folder to move");
		fireEvent.dragEnter(trigger, first);
		const popup = await screen.findByLabelText("Mail folders");
		assert.ok(!within(popup).queryByText("Reports"));
		fireEvent.dragOver(within(popup).getByText("Work"), first);
		assert.equal(first.dataTransfer.dropEffect, "move");
		await screen.findByText("Move 2 to Work");
		await within(popup).findByText("Reports", {}, { timeout: 2000 });
		fireEvent.drop(within(popup).getByText("Reports"), { dataTransfer: { getData: () => "unrelated" } });
		fireEvent.dragOver(within(popup).getByText("Inbox"), first);
		assert.equal(first.dataTransfer.dropEffect, "none");
		fireEvent.drop(within(popup).getByText("Inbox"), first);
		await waitFor(() => assert.ok(!screen.queryByLabelText("Mail folders")));
		assert.equal(calls.length, 0);
		const single = drag(2);
		await screen.findByText("Drop on a folder to move");
		fireEvent.dragEnter(trigger, single);
		fireEvent.drop(within(await screen.findByLabelText("Mail folders")).getByText("Sent"), single);
		await screen.findByText("1–40 of 41");
		assert.ok(box(1).checked && box(3).checked);
		const multi = drag(3);
		await screen.findByText("Drop on a folder to move");
		fireEvent.dragEnter(trigger, multi);
		fireEvent.drop(within(await screen.findByLabelText("Mail folders")).getByText("Reports"), multi);
		await screen.findByText("1–39 of 39");
		await screen.findByText("0 selected");
		assert.deepEqual(calls, [
			{ from: "Inbox", to: "Sent", messages: ["Item 2"] },
			{ from: "Inbox", to: "Work/Reports", messages: ["Item 1", "Item 3"] },
		]);
		assert.deepEqual(page.errors, []);
	} finally {
		await page.close(context);
	}
});

it("offers folder properties and subfolders, moves folders by drag, and confirms deletion to Trash", async () => {
	const { page, moves } = await editablePage();
	try {
		page.render(<Page />);
		const { screen, user } = page;
		await screen.findByText("1–40 of 42");
		async function show() {
			if (!screen.queryByLabelText("Mail folders")) await user.click(screen.getByLabelText("Folders · Inbox"));
			return within(await screen.findByLabelText("Mail folders"));
		}
		async function menu(name: string, item: string) {
			const popup = await show();
			fireEvent.contextMenu(popup.getByText(name), { button: 2, clientX: 30, clientY: 60 });
			await user.click(await screen.findByRole("menuitem", { name: item }));
			return within(await screen.findByRole("dialog"));
		}
		const properties = await menu("Work", "Folder properties");
		assert.equal(properties.getByText("Subfolders").nextElementSibling?.textContent, "1");
		await user.click(properties.getByText("Close"));
		await waitFor(() => assert.ok(!screen.queryByRole("dialog") && !screen.queryByRole("menu")));
		const create = await menu("Work", "New subfolder…");
		await user.type(create.getByLabelText("Subfolder name"), "Budget");
		await user.click(create.getByText("Create"));
		await waitFor(() => assert.ok(!screen.queryByText("Subfolder name")));
		const tree = await show();
		await tree.findByText("Budget");
		assert.equal(tree.getByText("Inbox").closest("button")?.draggable, false);
		const data = new Map<string, string>();
		const dataTransfer = {
			get types() {
				return [...data.keys()];
			},
			getData: (k: string) => data.get(k),
			setData: (k: string, v: string) => data.set(k, v),
			setDragImage: () => {},
			dropEffect: "none",
		};
		fireEvent.dragStart(tree.getByText("Travel").closest("button")!, { dataTransfer });
		assert.equal(data.size, 1);
		assert.doesNotMatch([...data.values()][0], /Travel/);
		await screen.findByText("Drop on a folder or Mailbox root");
		fireEvent.dragOver(tree.getByText("Travel"), { dataTransfer });
		assert.equal(dataTransfer.dropEffect, "none");
		fireEvent.dragOver(tree.getByText("Work"), { dataTransfer });
		assert.equal(dataTransfer.dropEffect, "move");
		fireEvent.drop(tree.getByText("Work"), { dataTransfer });
		await tree.findByLabelText("Work/Travel · 0 unread · 0 total");
		const deletion = await menu("Travel", "Delete folder…");
		assert.deepEqual(moves, [{ from: "Travel", parent: "Work" }]);
		await user.click(deletion.getByText("Move to Trash"));
		await waitFor(() => assert.equal(moves[1]?.parent, "Trash"));
		// Wait for the old popover to unmount and the refreshed destinations
		// to arrive before opening a new menu on the moved folder.
		await screen.findByRole("option", { name: "Trash/Travel" });
		await waitFor(() => assert.ok(!screen.queryByLabelText("Mail folders")));
		const trashed = await (await show()).findByLabelText("Trash/Travel · 0 unread · 0 total");
		fireEvent.contextMenu(trashed, { button: 2, clientX: 30, clientY: 60 });
		const reason = await screen.findByRole("menuitem", { name: "Already in Trash" });
		assert.equal(reason.getAttribute("aria-disabled"), "true");
		assert.ok(!screen.queryByRole("menuitem", { name: "Delete folder…" }));
		assert.ok(screen.getByRole("menuitem", { name: "Move folder…" }));
		assert.equal(moves.length, 2);
		assert.deepEqual(page.errors, []);
	} finally {
		await page.close(context);
	}
});

it("marks only an unread message continuously visible for three seconds, not quick previews or list-only views", async () => {
	const { page, seen } = await editablePage();
	const original = window.IntersectionObserver;
	try {
		window.IntersectionObserver = class {
			callback: IntersectionObserverCallback;
			constructor(callback: IntersectionObserverCallback) {
				this.callback = callback;
			}
			observe(target: Element) {
				if (target.matches("section"))
					this.callback(
						[
							{
								target,
								isIntersecting: true,
								intersectionRect: { height: 80 },
							} as unknown as IntersectionObserverEntry,
						],
						this as unknown as IntersectionObserver,
					);
			}
			disconnect() {}
			unobserve() {}
		} as unknown as typeof IntersectionObserver;
		page.render(<Page />);
		const { screen, user } = page;
		await user.click(await screen.findByText("Item 1"));
		await screen.findByText("Body Item 1");
		await user.click(screen.getByText("Item 2"));
		await screen.findByText("Body Item 2");
		await user.click(screen.getByLabelText("List only"));
		await new Promise((resolve) => setTimeout(resolve, 3200));
		assert.deepEqual(seen, []);
		const start = Date.now();
		await user.click(screen.getByLabelText("Split view"));
		await waitFor(() => assert.deepEqual(seen, ["Item 2"]), { timeout: 5000 });
		assert.ok(Date.now() - start >= 3000);
		assert.deepEqual(page.errors, []);
	} finally {
		window.IntersectionObserver = original;
		await page.close(context);
	}
});

it("opens independent Pi message panes by double click, menu and reader button without publishing Message-IDs", async () => {
	const { page } = await editablePage();
	const opened: string[] = [];
	const names = new Map<string, string | undefined>();
	function Area() {
		const [tabs, setTabs] = useState<string[]>([]);
		const [mail, show] = useState(true);
		if (messagePart.slot !== "side") throw new Error("Missing side entry");
		const Part = messagePart.component;
		const Name = messagePart.tabName;
		const side: SessionSide = {
			area: "test",
			open: (entry: unknown, value?: unknown) => {
				assert.deepEqual(entry, { part: messagePart.part });
				assert.equal(typeof value, "string");
				opened.push(String(value));
				setTabs((old) => [...new Set([...old, String(value)])]);
			},
		};
		return (
			<SessionSideProvider value={side}>
				{mail && (
					<>
						<button type="button" onClick={() => show(false)}>
							Close mailbox
						</button>
						<Page />
					</>
				)}
				{tabs.map((key, i) => (
					<div key={key} data-testid={`pane-${i}`}>
						{Name && (
							<Name
								session={ids.session("test")}
								piece={mailRoute.format(key)}
								onName={(title) => {
									names.set(key, title);
								}}
							/>
						)}
						<Part
							session={ids.session("test")}
							conversation={ids.conversation("main")}
							piece={mailRoute.format(key)}
							onPiece={() => {}}
						/>
					</div>
				))}
			</SessionSideProvider>
		);
	}
	try {
		assert.ok(messagePart.slot === "side" && messagePart.tabs === "each");
		page.render(<Area />);
		const { user, screen } = page;
		await user.dblClick(await screen.findByText("Item 1"));
		const first = within(await screen.findByTestId("pane-0"));
		await first.findByText("Body Item 1");
		await waitFor(() => assert.equal(names.get(opened[0]), "Reading"));
		await user.click(screen.getByLabelText("Open in new pane"));
		assert.equal(opened[0], opened[1]);
		fireEvent.contextMenu(screen.getByText("Item 2"), { button: 2, clientX: 44, clientY: 55 });
		await user.click(await screen.findByRole("menuitem", { name: "Open in new pane" }));
		const second = within(await screen.findByTestId("pane-1"));
		await second.findByText("Body Item 2");
		assert.notEqual(opened[0], opened[2]);
		assert.doesNotMatch(opened.join(""), /Item/);
		await user.click(screen.getByText("Close mailbox"));
		assert.ok(first.getByText("Body Item 1"));
		await user.click(first.getByText("Forward"));
		const edit = await first.findByLabelText("Locked forwarded message");
		assert.match(edit.textContent || "", /Body Item 1/);
		assert.equal(opened.length, 3);
		assert.ok(second.getByText("Body Item 2"));
		assert.ok(!screen.queryByLabelText("Notmuch search"));
		page.behavior.setTicks(id, []);
		await first.findByText("Mailbox unavailable.");
		await waitFor(() => assert.equal(names.get(opened[0]), undefined));
		assert.ok(!second.queryByText("Body Item 2"));
		assert.deepEqual(page.errors, []);
	} finally {
		await page.close(context);
	}
});

it("opens a standalone message tab from list-only mode and reloads from a local reference, not a stored body", async () => {
	const { page } = await editablePage();
	const opened: string[] = [];
	let storage: Record<string, string> = {};
	try {
		window.open = (url, target, features) => {
			assert.equal(target, "_blank");
			assert.match(features ?? "", /noopener/);
			opened.push(String(url));
			return null;
		};
		page.render(<Page />);
		await page.user.click(await page.screen.findByLabelText("List only"));
		await page.user.dblClick(await page.screen.findByText("Item 3"));
		assert.equal(opened.length, 1);
		assert.match(opened[0], /\/message\/[0-9a-f-]{36}/);
		assert.doesNotMatch(opened[0], /Item|Reading/);
		await new Promise((resolve) => setTimeout(resolve, 360));
		assert.equal(page.screen.getByLabelText("List only").ariaPressed, "true");
		storage = { ...window.localStorage };
		assert.doesNotMatch(JSON.stringify(storage), /Body Item|Reading/);
	} finally {
		await page.close(context);
	}
	const { page: tab } = await editablePage(opened[0], storage);
	try {
		tab.render(<Page />);
		await tab.screen.findByText("Body Item 3");
		assert.ok(!tab.screen.queryByLabelText("Notmuch search"));
		assert.ok(!tab.screen.queryByLabelText("Open in new tab"));
		assert.deepEqual(tab.errors, []);
	} finally {
		await tab.close(context);
	}
});

it("saves an inline reply on Back with incomplete recipients and discards only on confirmation", async () => {
	const { page, drafts } = await editablePage();
	try {
		page.render(<Page />);
		const { screen, user } = page;
		await user.click(await screen.findByText("Item 1"));
		await user.click(await screen.findByText("Reply all"));
		const form = within(await screen.findByLabelText("Compose mail"));
		assert.equal((form.getByLabelText("Subject") as HTMLInputElement).value, "Re: Reading");
		assert.ok(form.getByLabelText("Message body"));
		assert.equal(drafts.size, 0);
		assert.ok(!form.queryByText("Send"));
		assert.ok(form.getByText("mail@example.invalid"));
		const body = form.getByLabelText("Message body");
		assert.ok(!body.closest("details"));
		assert.match(body.querySelector("blockquote")?.textContent || "", /Body Item 1/);
		assert.ok(screen.getByLabelText("Notmuch search"));
		await user.type(form.getByLabelText("To"), "a@example.org,b@example.org{Enter}");
		await user.click(form.getByLabelText("Remove a@example.org"));
		assert.ok(form.getByText("b@example.org"));
		await user.click(form.getByText("Bcc"));
		await user.type(form.getByLabelText("Bcc"), "unfinished");
		await user.click(form.getByLabelText("Discard draft"));
		await user.click(form.getByText("Keep editing"));
		assert.ok(form.getByText("unfinished"));
		await user.click(form.getByLabelText("Back to mail"));
		await waitFor(() => assert.ok(!screen.queryByLabelText("Compose mail")));
		const saved = [...drafts.values()][0];
		assert.deepEqual(saved.draft.bcc, ["unfinished"]);
		assert.ok(saved.draft.body?.includes("Body Item 1"));
		assert.equal(saved.draft.inReplyTo, "Item 1");
		await user.click(screen.getByLabelText("Folders · Inbox"));
		await user.click(await screen.findByLabelText("Drafts · 1 saved on Pi"));
		await user.click(await screen.findByRole("button", { name: /Edit draft: Re: Reading/ }));
		const reopened = within(await screen.findByLabelText("Compose mail"));
		assert.ok(reopened.getByText("unfinished"));
		await user.click(reopened.getByLabelText("Discard draft"));
		await user.click(reopened.getByText("Discard"));
		await waitFor(() => assert.equal(drafts.size, 0));
		await user.click(await screen.findByText("Item 1"));
		await screen.findByText("Forward");
		await user.click(screen.getByText("Forward"));
		const forward = within(await screen.findByLabelText("Compose mail"));
		assert.equal((forward.getByLabelText("Subject") as HTMLInputElement).value, "Fwd: Reading");
		assert.ok(!forward.getByLabelText("Message body").textContent);
		assert.ok(forward.getByLabelText("Locked forwarded message").textContent?.includes("Body Item 1"));
		await user.click(forward.getByText("Edit forwarded message"));
		assert.ok(!forward.queryByLabelText("Locked forwarded message"));
		assert.ok(forward.getByLabelText("Message body").textContent?.includes("Forwarded message"));
		assert.ok(!forward.getByText("Forwarded message").closest("details"));
		assert.ok(!forward.queryByText("b@example.org"));
		assert.deepEqual(page.errors, []);
	} finally {
		await page.close(context);
	}
});

it("flushes on compose tab close, keeping independent tabs across remounts without storing subjects in the browser", async () => {
	const { page, drafts, state } = await editablePage();
	function Area() {
		const [tabs, setTabs] = useState<string[]>([]);
		const [visible, show] = useState(true);
		if (composePart.slot !== "side") throw new Error("missing compose pane");
		const Part = composePart.component;
		const side: SessionSide = {
			area: "test",
			open(entry: unknown, value?: unknown) {
				assert.deepEqual(entry, { part: composePart.part });
				assert.match(String(value), /^[a-f0-9-]{36}$/);
				setTabs((old) => [...old, String(value)]);
			},
		};
		return (
			<SessionSideProvider value={side}>
				<Page />
				<button type="button" onClick={() => show(!visible)}>
					Toggle editors
				</button>
				{visible &&
					tabs.map((key) => (
						<Part
							key={key}
							session={ids.session("test")}
							conversation={ids.conversation("main")}
							piece={[key]}
							onPiece={() => {}}
						/>
					))}
			</SessionSideProvider>
		);
	}
	try {
		page.render(<Area />);
		const { screen, user } = page;
		const button = await screen.findByLabelText("New mail");
		await user.click(button);
		await user.type(await screen.findByLabelText("Subject"), "secret subject");
		await user.type(screen.getByLabelText("To"), "private@example.org{Enter}");
		await user.click(button);
		await waitFor(() => assert.equal(screen.getAllByLabelText("Compose mail").length, 2));
		const toggle = screen.getByText("Toggle editors");
		await user.click(toggle);
		await waitFor(() => assert.equal(drafts.size, 1));
		await user.click(toggle);
		await screen.findByText("private@example.org");
		assert.deepEqual(
			screen.getAllByLabelText("Subject").map((el) => (el as HTMLInputElement).value),
			["secret subject", ""],
		);
		assert.equal(screen.getAllByText("private@example.org").length, 1);
		assert.doesNotMatch(JSON.stringify(window.localStorage), /secret subject|private@example/);
		state.error = "Draft was changed elsewhere.";
		await user.type(screen.getAllByLabelText("Subject")[0], " changed");
		await user.click(toggle);
		await screen.findByText("Reopen unsaved draft");
		await user.click(toggle);
		assert.equal((screen.getAllByLabelText("Subject")[0] as HTMLInputElement).value, "secret subject changed");
		assert.equal([...drafts.values()][0].draft.subject, "secret subject");
		state.error = "";
		await user.click(screen.getByText("Save as new draft"));
		await waitFor(() => assert.equal(drafts.size, 2));
		assert.deepEqual(
			[...drafts.values()].map((row) => row.draft.subject),
			["secret subject", "secret subject changed"],
		);
		assert.ok(!screen.queryByText("Reopen unsaved draft"));
		page.behavior.setTicks(id, []);
		await waitFor(() => assert.ok(!screen.queryByLabelText("Compose mail")));
		assert.deepEqual(page.errors, []);
	} finally {
		await page.close(context);
	}
});

it("switches only the reader to edit and composes separately for a right-clicked row with safe original formatting", async () => {
	const { page } = await editablePage();
	const opened: string[] = [];
	function Area() {
		const [tab, show] = useState<string>();
		if (composePart.slot !== "side") throw new Error("missing compose pane");
		const Part = composePart.component;
		const side: SessionSide = {
			area: "inline",
			open(entry: unknown, value?: unknown) {
				assert.deepEqual(entry, { part: composePart.part });
				opened.push(String(value));
				show(String(value));
			},
		};
		return (
			<SessionSideProvider value={side}>
				<Page />
				{tab && (
					<div data-testid="extra">
						<Part
							session={ids.session("test")}
							conversation={ids.conversation("main")}
							piece={[tab]}
							onPiece={() => {}}
						/>
					</div>
				)}
			</SessionSideProvider>
		);
	}
	try {
		page.render(<Area />);
		const { screen, user } = page;
		await user.click(await screen.findByText("Item 1"));
		await user.click(await screen.findByText("Reply"));
		const body = await screen.findByLabelText("Message body");
		assert.equal(opened.length, 0);
		assert.ok(body.closest("article"));
		assert.match(body.querySelector("blockquote")?.textContent || "", /Body Item 1/);
		await user.type(screen.getByLabelText("Subject"), " draft");
		await user.click(screen.getByText("Item 2"));
		await screen.findByText("Body Item 2");
		await user.click(screen.getByText("Item 1"));
		assert.equal(((await screen.findByLabelText("Subject")) as HTMLInputElement).value, "Re: Reading draft");
		fireEvent.contextMenu(screen.getByText("Item 4"), { button: 2, clientX: 40, clientY: 30 });
		await screen.findByRole("menuitem", { name: "Reply" });
		assert.ok(screen.getByRole("menuitem", { name: "Reply all" }));
		await user.click(screen.getByRole("menuitem", { name: "Forward" }));
		const pane = within(await screen.findByTestId("extra"));
		assert.equal(opened.length, 1);
		const forwarded = await pane.findByLabelText("Message body");
		assert.equal((pane.getByLabelText("Subject") as HTMLInputElement).value, "Fwd: Reading");
		assert.ok(pane.getByLabelText("Locked forwarded message").querySelector("iframe"));
		assert.ok(!forwarded.querySelector("blockquote"));
		assert.equal(pane.queryByLabelText("External content"), null);
		assert.equal(
			pane.getByTitle("Formatted message · remote content blocked").getAttribute("src"),
			`${framePath}/local`,
		);
		await user.click(pane.getByText("Load external content"));
		assert.equal(
			pane.getByTitle("Formatted message · external content enabled").getAttribute("src"),
			`${framePath}/external`,
		);
		await user.click(pane.getByText("Plain text"));
		assert.equal(pane.queryByText("Load external content"), null);
		await user.click(pane.getByText("Formatted text"));
		assert.equal(
			pane.getByTitle("Formatted message · remote content blocked").getAttribute("src"),
			`${framePath}/local`,
		);
		await user.click(pane.getByText("Edit forwarded message"));
		assert.equal(forwarded.querySelector("blockquote strong")?.textContent, "Bold");
		assert.equal(forwarded.querySelector("em")?.textContent, "Styled");
		assert.equal(forwarded.querySelector("li")?.textContent, "One");
		assert.equal(forwarded.querySelectorAll("table").length, 1);
		assert.equal(forwarded.querySelector("td")?.textContent, "12");
		assert.equal(forwarded.querySelector("a")?.getAttribute("href"), "https://example.org/");
		assert.doesNotMatch(forwarded.innerHTML, /javascript:|evil.invalid|ignore|<script|<img|Body Item 4/);
		assert.ok(screen.getByText(/Body Item 1/));
		assert.deepEqual(page.errors, []);
	} finally {
		await page.close(context);
	}
});

it("autosaves locally and reopens a locked forward alongside provider drafts after a fresh page", async () => {
	const local = draftFixture();
	const first = await editablePage(undefined, undefined, local, "Utkast");
	try {
		const { page } = first;
		page.render(<Page />);
		const { screen, user } = page;
		await user.click(await screen.findByText("Item 4"));
		await user.click(await screen.findByText("Forward"));
		const form = within(await screen.findByLabelText("Compose mail"));
		await user.type(form.getByLabelText("Subject"), " — local only");
		assert.equal(local.state.saved, 0);
		await form.findByText("Saved on Pi", {}, { timeout: 4500 });
		const { draft, revision } = [...local.drafts.values()][0];
		assert.equal(revision, 1);
		assert.equal(draft.mode, "forward");
		assert.equal(draft.subject, "Fwd: Reading — local only");
		assert.match(draft.forwarded?.html ?? "", /evil.invalid/);
		assert.doesNotMatch(JSON.stringify(window.localStorage), /evil.invalid|local only|Reading/);
	} finally {
		await first.page.close(context);
	}
	const { page } = await editablePage(undefined, undefined, local, "Utkast");
	try {
		page.render(<Page />);
		const { screen, user } = page;
		await user.click(await screen.findByLabelText("Folders · Inbox"));
		await user.click(within(await screen.findByLabelText("Mail folders")).getByText("Utkast"));
		const localRow = await screen.findByRole("button", { name: /Edit draft: Fwd: Reading/ });
		assert.ok(await screen.findByText("Item 1"));
		assert.equal(screen.queryByLabelText("Drafts · 1 saved on Pi"), null);
		await user.click(localRow);
		const form = within(await screen.findByLabelText("Compose mail"));
		assert.ok(local.state.loads > 0);
		assert.ok(form.getByLabelText("Locked forwarded message"));
		assert.ok(form.getByTitle("Formatted message · remote content blocked"));
		await user.click(form.getByText("Edit forwarded message"));
		await user.click(form.getByLabelText("Save draft"));
		await form.findByText("Saved on Pi");
		const { draft, revision } = [...local.drafts.values()][0];
		assert.equal(revision, 2);
		assert.equal(draft.forwarded, undefined);
		assert.match(draft.body ?? "", /Forwarded message/);
		assert.doesNotMatch(draft.body ?? "", /evil.invalid/);
		await user.click(form.getByLabelText("Back to mail"));
		await waitFor(() => assert.ok(!screen.queryByLabelText("Compose mail")));
		page.behavior.setTicks(id, ["read", "organize"]);
		await waitFor(() => assert.ok(!screen.queryByLabelText("New mail")));
		assert.ok(!screen.queryByLabelText("Saved on Pi"));
		assert.deepEqual(page.errors, []);
	} finally {
		await page.close(context);
	}
});

it("skips untouched messages, serializes edits during save and keeps a failed Back available for retry", async () => {
	const { page, state, drafts } = await editablePage();
	try {
		page.render(<Page />);
		const { screen, user } = page;
		await user.click(await screen.findByLabelText("New mail"));
		await user.click(await screen.findByLabelText("Back to mail"));
		await waitFor(() => assert.ok(!screen.queryByLabelText("Compose mail")));
		assert.equal(state.saved, 0);
		await user.click(screen.getByLabelText("New mail"));
		const form = within(await screen.findByLabelText("Compose mail"));
		const subject = form.getByLabelText("Subject");
		await user.type(subject, "First");
		const { promise, resolve } = Promise.withResolvers<void>();
		state.wait = promise;
		fireEvent.keyDown(subject, { ctrlKey: true, key: "s" });
		await form.findByText("Saving…");
		await user.type(subject, " and latest");
		fireEvent.keyDown(subject, { metaKey: true, key: "s" });
		assert.equal(state.saved, 1);
		resolve();
		await form.findByText("Saved on Pi");
		assert.equal(state.saved, 2);
		assert.equal(drafts.size, 1);
		assert.equal([...drafts.values()][0].draft.subject, "First and latest");
		state.error = "Cannot write.";
		await user.type(subject, "!");
		await user.click(form.getByLabelText("Back to mail"));
		await form.findByText(/Cannot write/);
		assert.equal((subject as HTMLInputElement).value, "First and latest!");
		state.error = "";
		await user.click(form.getByText("Retry"));
		await form.findByText("Saved on Pi");
		assert.equal([...drafts.values()][0].draft.subject, "First and latest!");
		assert.ok(!screen.queryByText("Reopen unsaved draft"));
		assert.deepEqual(page.errors, []);
	} finally {
		await page.close(context);
	}
});

it("shows sync status in a custom Drafts folder and offers to keep both versions after a conflict", async () => {
	const fixture = draftFixture();
	const key = crypto.randomUUID();
	fixture.drafts.set(key, {
		revision: 1,
		draft: { mode: "new", from: "me@example.org", subject: "Continue here", to: [], cc: [], bcc: [] },
	});
	fixture.state.sync = "synced";
	const { page } = await editablePage(undefined, undefined, fixture, "My writing", true);
	try {
		page.render(<Page />);
		const { screen, user } = page;
		await user.click(await screen.findByLabelText("Folders · Inbox"));
		await user.click(within(await screen.findByLabelText("Mail folders")).getByText("My writing"));
		await user.click(await screen.findByRole("button", { name: /Edit draft: Continue here/ }));
		const form = within(await screen.findByLabelText("Compose mail"));
		await form.findByText("Synced to mailbox");
		await user.click(form.getByLabelText("Discard draft"));
		assert.ok(form.getByText(/remove any synced copy/));
		await user.click(form.getByText("Keep editing"));
		fixture.state.sync = "pending";
		await user.type(form.getByLabelText("Subject"), "!");
		await user.click(form.getByLabelText("Save draft"));
		await form.findByText("Saved on Pi — pending sync");
		fixture.state.sync = "conflict";
		await user.type(form.getByLabelText("Subject"), "!");
		await user.click(form.getByLabelText("Save draft"));
		await form.findByText(/Conflict:/);
		fixture.state.sync = "pending";
		await user.click(form.getByText("Save as new draft"));
		await waitFor(() => assert.equal(fixture.drafts.size, 2));
		assert.equal(fixture.drafts.get(key)?.revision, 3);
		assert.deepEqual(page.errors, []);
	} finally {
		await page.close(context);
	}
});

it("shares only a saved draft, follows clean agent edits and protects simultaneous typing", async () => {
	const fixture = draftFixture();
	fixture.state.agents = true;
	const { page, state, drafts } = await editablePage(undefined, undefined, fixture);
	try {
		page.render(<Page />);
		const { screen, user } = page;
		await user.click(await screen.findByLabelText("New mail"));
		const form = within(await screen.findByLabelText("Compose mail"));
		const share = await form.findByRole("button", { name: "Share with agents" });
		assert.equal((share as HTMLButtonElement).disabled, true);
		const original = form.getByLabelText("Message body");
		await user.type(form.getByLabelText("Subject"), "First idea");
		await user.click(share);
		await form.findByText("Stop sharing");
		const [key] = state.shared;
		const first = drafts.get(key)!;
		assert.equal(first.revision, 1);
		assert.equal(original, form.getByLabelText("Message body"));
		drafts.set(key, {
			revision: 2,
			draft: { ...first.draft, subject: "Revised", body: "<p>First contribution</p>" },
		});
		state.version++;
		await screen.findByText("Draft updated", {}, { timeout: 6500 });
		await screen.findByText("First contribution");
		const subject = form.getByLabelText("Subject") as HTMLInputElement;
		assert.equal(subject.value, "Revised");
		await user.type(subject, " by me");
		drafts.set(key, {
			revision: 3,
			draft: { ...first.draft, subject: "Changed concurrently", body: "<p>Second contribution</p>" },
		});
		state.version++;
		await user.click(form.getByLabelText("Save draft"));
		await user.click(await form.findByText("Reload latest"));
		await user.click(form.getByText("Keep editing"));
		assert.equal(subject.value, "Revised by me");
		assert.equal(drafts.get(key)!.revision, 3);
		await user.click(form.getByText("Reload latest"));
		await user.click(form.getByText("Discard edits"));
		await screen.findByText("Second contribution");
		assert.equal((form.getByLabelText("Subject") as HTMLInputElement).value, "Changed concurrently");
		await user.click(form.getByText("Stop sharing"));
		await form.findByText("Share with agents");
		assert.equal(state.shared.size, 0);
		assert.equal(drafts.get(key)!.revision, 3);
		assert.deepEqual(page.errors, []);
	} finally {
		await page.close(context);
	}
});
