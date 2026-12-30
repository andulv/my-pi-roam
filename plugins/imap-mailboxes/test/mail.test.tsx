import assert from "node:assert/strict";
import { it } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import { pageStandIns, standIn, standInValue } from "@earendil-works/pi-roam/v1/testing/page";
import { PageView, useLinks, usePageView } from "@earendil-works/pi-roam/v1/web";
import { waitFor, within } from "@testing-library/dom";
import { Mailbox, MicrosoftApp, Reader } from "../contract.ts";
import { safeMarkup } from "../markup.ts";
import { readerStyle } from "../reader-style.ts";
import web from "../web.tsx";

const pi = ids.workspace("pi");
const id = ids.thing("test", Mailbox);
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
							{ name: "Inbox", unread: 1, total: 1 },
							{ name: "Sent", unread: 0, total: 1 },
						],
						error: "",
					}),
					list: async ({ threads, folder }) => {
						grouping.push(threads);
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
							more: false,
							error: "",
						};
					},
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
		await page.user.click(within(popup).getByText("All mail"));
		await screen.findByLabelText("Folders · All mail");
		await waitFor(() => assert.equal(screen.queryByLabelText("Mail folders"), null));
		await screen.findByText("Sender");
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
		const contents = await screen.findByText("Message contents");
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
		assert.equal(screen.getByText("Message contents"), contents);
		await page.user.click(screen.getByText("Formatted text"));
		const frame = await screen.findByTitle("Formatted message · remote content blocked");
		assert.equal(frame.getAttribute("sandbox"), "");
		assert.match(frame.getAttribute("srcdoc") ?? "", /<p>Formatted contents<\/p>/);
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
					setClient: async ({ id, secret }) => {
						assert.equal(id, clientId);
						assert.equal(new TextDecoder().decode(secret), "synthetic");
						client.set(id);
						return { error: "" };
					},
				})),
			],
			builtIns: ["things", "transcript", "mentions", "preferences", "files"],
			facets: [{ name: "catherder.imap-mailboxes", facet: web }],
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
		await user.type(secret, "synthetic");
		await user.click(screen.getByText("Save application"));
		await screen.findByText(/Saved in Pi Secrets/);
		assert.equal(secret.value, "");
		page.behavior.setTicks(app, ["read"]);
		await waitFor(() => assert.ok(!screen.queryByLabelText("Client secret Value")));
		assert.deepEqual(page.errors, []);
	} finally {
		await page.close(context);
	}
});
