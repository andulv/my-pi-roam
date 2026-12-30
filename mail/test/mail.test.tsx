import assert from "node:assert/strict";
import { it } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import { pageStandIns, standIn, standInValue } from "@earendil-works/pi-roam/v1/testing/page";
import { PageView, usePageView } from "@earendil-works/pi-roam/v1/web";
import { waitFor } from "@testing-library/dom";
import { Mailbox, Reader } from "../contract.ts";
import web, { safeMarkup } from "../web.tsx";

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
it("connects a mailbox and opens a conversation; hides settings for readers", async () => {
	const ready = standInValue(true);
	let configured = false;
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
						host: configured ? "local" : "",
						port: 993,
						user: configured ? "user" : "",
						minutes: 5,
						phase: "",
						last: configured ? "2026-01-01T00:00:00Z" : "",
						attempt: "",
						error: "",
						available: configured,
					}),
					configure: async (args) => {
						assert.equal(args.minutes, 5);
						configured = true;
						return { error: "" };
					},
					refresh: async () => ({ error: "" }),
					run: async () => ({ output: "", error: "" }),
					folders: async () => ({ folders: [{ name: "Inbox", unread: 1, total: 1 }], error: "" }),
					list: async () => ({
						rows: [
							{
								id: "1",
								date: 1,
								subject: "A subject",
								from: "Sender",
								count: 1,
								unread: true,
								attachment: false,
							},
						],
						more: false,
						error: "",
					}),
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
								html: "",
								files: [],
							},
						],
						error: "",
					}),
					download: async () => ({ error: "" }),
				})),
			],
			builtIns: ["things", "transcript", "mentions", "preferences"],
			facets: [{ name: "catherder.mail", facet: web }],
			address: `/w/${pi}/t/${id}?view=${Reader}`,
		},
		context,
	);
	try {
		page.render(<Page />);
		const screen = page.screen;
		await page.user.type(await screen.findByLabelText("IMAP server"), "local");
		await page.user.type(screen.getByLabelText("Username"), "user");
		await page.user.type(screen.getByLabelText("Password or app password"), "sample");
		await page.user.click(screen.getByText("Connect and sync"));
		await page.user.click(await screen.findByText("A subject"));
		await screen.findByText("Message contents");
		page.behavior.setTicks(id, ["read"]);
		await screen.findByText("Message contents");
		await waitFor(() => assert.ok(!screen.queryByText("Settings")));
		assert.deepEqual(page.errors, []);
	} finally {
		await page.close(context);
	}
});
