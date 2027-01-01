import assert from "node:assert/strict";
import { it } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import type { AttemptId } from "@earendil-works/pi-roam/v1/auth";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import { pageStandIns, standIn, standInValue } from "@earendil-works/pi-roam/v1/testing/page";
import { componentOf, useLinks } from "@earendil-works/pi-roam/v1/web";
import { SignInForm } from "@earendil-works/pi-roam/v1/web/auth";
import { PaneShown } from "@earendil-works/pi-roam/v1/web/layout";
import { fireEvent, waitFor, within } from "@testing-library/dom";
import { type Change, MicrosoftApp } from "../contract.ts";
import { displayHtml } from "../display-html.ts";
import { ImportView } from "../import-view.tsx";
import { emptyFrame, framePath, sandbox } from "../mail-frame.ts";
import { cleanBody, safeMarkup } from "../markup.ts";
import { readerStyle } from "../reader-style.ts";
import web from "../web.tsx";
import { activePane, editablePage, id, mailPage, mailStatus, Page, pi } from "./mail-page.tsx";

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
	let configured = false;
	let refreshes = 0;
	const grouping: boolean[] = [];
	const requested: number[] = [];
	const page = await mailPage(["read", "manage"], {
		status: async () =>
			mailStatus({
				host: configured ? "local" : "",
				user: configured ? "user" : "",
				email: configured ? "team@example.org" : "",
				minutes: 5,
				last: configured ? "2026-01-01T00:00:00Z" : "",
				available: configured,
			}),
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
	});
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
		await page.user.click(screen.getByText("Connection"));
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
		assert.ok(screen.getByRole("tab", { name: "list.csv" }));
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
			builtIns: ["things"],
			facets: [{ name: "catherder.imap-mailboxes", facet: web }],
			components: [
				componentOf(SignInForm, ({ forThing, label, onDone }) => (
					<button type="button" onClick={async () => onDone(await forThing!.start("oauth", context))}>
						{label}
					</button>
				)),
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
	const progress = { seconds: 124, quiet: 92, downloaded: 123, folders: 4, measured: true, processed: 0, total: 0 };
	const status = mailStatus({
		microsoft: true,
		clientReady: true,
		phase: "Downloading",
		available: false,
		last: "",
		progress,
	});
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
					progress: { ...progress, quiet: 0, processed: 56, total: 123 },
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
	const status = mailStatus();
	const names = ["Inbox", "Papirkurv"];
	const inbox = ["first", "second", "third"];
	function edited(change: Change) {
		status.revision++;
		status.changes.push(change);
		return { error: "", changed: change.count, pending: status.changes.reduce((n, c) => n + c.count, 0), failed: [] };
	}
	const page = await mailPage(["read", "organize", "manage"], {
		status: async () => ({ ...status, changes: [...status.changes] }),
		listDrafts: async () => ({ drafts: [], error: "" }),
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
	});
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
		await user.click(screen.getByText("Organizing"));
		assert.ok(screen.getByText(/People and agents with Organize access/));
		assert.equal(screen.queryByLabelText("Trash folder"), null);
		await user.click(screen.getByLabelText("Enable organizing"));
		const trash = screen.getByLabelText("Trash folder");
		assert.equal((trash as HTMLSelectElement).value, "");
		await user.selectOptions(trash, "Papirkurv");
		await user.click(screen.getByLabelText("Save organizing settings"));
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
		await user.click(screen.getByText("Organizing"));
		assert.ok((screen.getByLabelText("Enable organizing") as HTMLInputElement).disabled);
		await user.click(screen.getByLabelText("Refresh"));
		await waitFor(() => assert.ok(!screen.queryByLabelText("4 pending changes")));
		assert.ok(!(screen.getByLabelText("Enable organizing") as HTMLInputElement).disabled);
		assert.deepEqual(page.errors, []);
	} finally {
		await page.close(context);
	}
});

it("selects by page and range and drops only this list's dragged messages", async () => {
	const { page, calls } = await editablePage({ size: 42 });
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
		await screen.findByText("Item 1");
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

it("restores the mailbox working context after a remount, without restoring bulk selections or changing the URL", async () => {
	const { page } = await editablePage({ size: 42 });
	try {
		const { screen, user } = page;
		page.render(<Page />);
		const url = window.location.href;
		await user.click(await screen.findByLabelText("Folders · Inbox"));
		await user.click(within(await screen.findByLabelText("Mail folders")).getByText("Sent"));
		await user.type(screen.getByLabelText("Notmuch search"), "private-term{Enter}x");
		await screen.findByText("1–40 of 42");
		await user.click(screen.getByLabelText("Next page"));
		await user.click(await screen.findByText("Item 42"));
		await user.click(screen.getByLabelText("Select Item 41"));
		const list = () => screen.getByLabelText("Mail results");
		const article = (await screen.findByText("Body Item 42")).closest("article")!;
		fireEvent.scroll(list(), { target: { scrollTop: 71 } });
		fireEvent.scroll(article, { target: { scrollTop: 123 } });
		await user.click(screen.getByLabelText("Reader only"));
		page.render(<Page key="back" />);
		await waitFor(() => assert.ok(!article.isConnected));
		await screen.findByText("41–42 of 42");
		assert.ok(screen.getByLabelText("Folders · Sent"));
		assert.equal((screen.getByLabelText("Notmuch search") as HTMLInputElement).value, "private-termx");
		assert.equal(screen.getByLabelText("Reader only").ariaPressed, "true");
		assert.equal((await screen.findByText("Body Item 42")).closest("article")!.scrollTop, 123);
		assert.equal(list().scrollTop, 71);
		assert.equal((screen.getByLabelText("Select Item 41") as HTMLInputElement).checked, false);
		assert.equal(window.location.href, url);
		assert.doesNotMatch(JSON.stringify(window.localStorage), /private-term|Item 42/);
		assert.deepEqual(page.errors, []);
	} finally {
		await page.close(context);
	}
});

it("marks only messages visible for three seconds, not quick previews, hidden tabs or list-only views", async (t) => {
	const { page, seen } = await editablePage();
	let observed = 0,
		disconnected = 0;
	const original = window.IntersectionObserver;
	try {
		window.IntersectionObserver = class {
			callback: IntersectionObserverCallback;
			constructor(callback: IntersectionObserverCallback) {
				this.callback = callback;
			}
			observe(target: Element) {
				if (!target.matches("section")) return;
				observed++;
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
			disconnect() {
				disconnected++;
			}
			unobserve() {}
		} as unknown as typeof IntersectionObserver;
		const show = (shown: boolean) =>
			page.render(
				<PaneShown value={shown}>
					<Page />
				</PaneShown>,
			);
		show(true);
		const { screen } = page;
		const first = await screen.findByText("Item 1");
		// Drive the observer's elapsed time and its queued timeouts with one clock.
		t.mock.timers.enable({ apis: ["Date", "setTimeout"] });
		t.mock.method(performance, "now", () => Date.now());
		fireEvent.click(first);
		await screen.findByText("Body Item 1");
		fireEvent.click(screen.getByLabelText("Open in new tab"));
		await screen.findByRole("tab", { name: "Reading" });
		await activePane().findByText("Body Item 1");
		fireEvent.click(screen.getByRole("tab", { name: "Mail" }));
		fireEvent.click(screen.getByText("Item 2"));
		await screen.findByText("Body Item 2");
		fireEvent.click(screen.getByLabelText("List only"));
		await waitFor(() => assert.equal(screen.getByLabelText("List only").ariaPressed, "true"));
		t.mock.timers.tick(3200);
		assert.deepEqual(seen, []);
		const before = observed;
		fireEvent.click(screen.getByLabelText("Split view"));
		await waitFor(() => assert.ok(observed > before));
		disconnected = 0;
		show(false);
		await waitFor(() => assert.ok(disconnected > 0));
		t.mock.timers.tick(15001);
		assert.deepEqual(seen, []);
		const hidden = observed;
		show(true);
		await waitFor(() => assert.ok(observed > hidden));
		t.mock.timers.tick(2999);
		assert.deepEqual(seen, []);
		t.mock.timers.tick(1);
		t.mock.timers.reset();
		await waitFor(() => assert.deepEqual(seen, ["Item 2"]));
		assert.deepEqual(page.errors, []);
	} finally {
		window.IntersectionObserver = original;
		await page.close(context);
	}
});

it("opens and reuses mailbox tabs from the list, reader and menu without changing the URL", async () => {
	const { page } = await editablePage();
	try {
		page.render(<Page />);
		const { user, screen } = page;
		const row = await screen.findByText("Item 1");
		const address = window.location.href;
		await user.dblClick(row);
		await activePane().findByText("Body Item 1");
		const mail = screen.getByRole("tab", { name: "Mail" });
		await user.click(mail);
		assert.ok(row.isConnected);
		await user.click(screen.getByLabelText("Open in new tab"));
		assert.equal(screen.getAllByRole("tab").length, 2);
		assert.ok(activePane().getByText("Body Item 1"));
		await user.click(mail);
		fireEvent.contextMenu(screen.getByText("Item 2"), { button: 2, clientX: 44, clientY: 55 });
		await user.click(await screen.findByRole("menuitem", { name: "Open in new tab" }));
		await activePane().findByText("Body Item 2");
		assert.equal(screen.getAllByRole("tab").length, 3);
		await user.click(screen.getByRole("tab", { name: "Item 1" }));
		await user.click(activePane().getByText("Forward"));
		const edit = await activePane().findByLabelText("Locked forwarded message");
		assert.match(edit.textContent || "", /Body Item 1/);
		assert.equal(window.location.href, address);
		assert.doesNotMatch(JSON.stringify(window.localStorage), /Item 1|Body Item|Reading/);
		await user.click(screen.getByLabelText("Close Item 1"));
		await user.click(screen.getByLabelText("Close Item 2"));
		assert.ok(row.isConnected);
		assert.equal(screen.getAllByRole("tab").length, 1);
		page.behavior.setTicks(id, []);
		await waitFor(() => assert.ok(!screen.queryByText("Body Item 1")));
		assert.deepEqual(page.errors, []);
	} finally {
		await page.close(context);
	}
});
it("keeps list-only mode when double-clicking a message", async () => {
	const { page } = await editablePage();
	try {
		page.render(<Page />);
		await page.user.click(await page.screen.findByLabelText("List only"));
		await page.user.dblClick(await page.screen.findByText("Item 3"));
		await activePane().findByText("Body Item 3");
		// Wait past the 300 ms single-click delay: a pending preview would change the mode.
		await new Promise((resolve) => setTimeout(resolve, 360));
		await page.user.click(page.screen.getByRole("tab", { name: "Mail" }));
		assert.equal(page.screen.getByLabelText("List only").ariaPressed, "true");
		assert.deepEqual(page.errors, []);
	} finally {
		await page.close(context);
	}
});
