import assert from "node:assert/strict";
import { it } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { fireEvent, waitFor, within } from "@testing-library/dom";
import { framePath } from "../mail-frame.ts";
import { activePane, draftFixture, editablePage, id, Page } from "./mail-page.tsx";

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

it("moves an inline reply into a draft tab without leaving a second editor", async () => {
	const { page } = await editablePage();
	try {
		page.render(<Page />);
		const { screen, user } = page;
		await user.click(await screen.findByText("Item 1"));
		await user.click(await screen.findByText("Reply"));
		await user.type(await screen.findByLabelText("Subject"), " inline");
		await user.click(screen.getByLabelText("Save draft"));
		await screen.findByText("Saved on Pi");
		await user.click(screen.getByLabelText("Folders · Inbox"));
		await user.click(await screen.findByLabelText("Drafts · 1 saved on Pi"));
		await user.click(await screen.findByRole("button", { name: /Edit draft: Re: Reading inline/ }));
		await screen.findByRole("tab", { name: "Re: Reading inline" });
		await user.click(screen.getByRole("tab", { name: "Mail" }));
		await user.click(screen.getByLabelText("Folders · Drafts"));
		await user.click(within(await screen.findByLabelText("Mail folders")).getByText("Inbox"));
		await user.click(await screen.findByText("Item 1"));
		await activePane().findByText("Body Item 1");
		assert.equal(screen.getAllByLabelText("Compose mail").length, 1);
		assert.deepEqual(page.errors, []);
	} finally {
		await page.close(context);
	}
});

it("flushes on compose tab close, keeping independent drafts without storing subjects in the browser", async () => {
	const { page, drafts, state } = await editablePage();
	try {
		page.render(<Page />);
		const { user, screen } = page;
		const button = await screen.findByLabelText("New mail");
		await user.click(button);
		await user.type(await screen.findByLabelText("Subject"), "secret subject");
		await user.type(screen.getByLabelText("To"), "private@example.org{Enter}");
		await user.click(screen.getByRole("tab", { name: "Mail" }));
		await user.click(button);
		await waitFor(() => assert.equal(screen.getAllByLabelText("Compose mail").length, 2));
		assert.equal((activePane().getByLabelText("Subject") as HTMLInputElement).value, "");
		await user.click(screen.getByRole("tab", { name: "secret subject" }));
		assert.ok(activePane().getByText("private@example.org"));
		assert.doesNotMatch(JSON.stringify(window.localStorage), /secret subject|private@example/);
		await user.click(screen.getByLabelText("Close secret subject"));
		await waitFor(() => assert.equal(drafts.size, 1));
		await user.click(screen.getByRole("tab", { name: "Mail" }));
		await user.click(screen.getByLabelText("Folders · Inbox"));
		await user.click(await screen.findByLabelText("Drafts · 1 saved on Pi"));
		await user.click(await screen.findByRole("button", { name: /Edit draft: secret subject/ }));
		state.error = "Draft was changed elsewhere.";
		await user.type(await activePane().findByLabelText("Subject"), " changed");
		await user.click(screen.getByLabelText("Close secret subject changed"));
		await user.click(await screen.findByText("Reopen unsaved draft"));
		assert.equal((activePane().getByLabelText("Subject") as HTMLInputElement).value, "secret subject changed");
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
	try {
		page.render(<Page />);
		const { screen, user } = page;
		await user.click(await screen.findByText("Item 1"));
		await user.click(await screen.findByText("Reply"));
		const body = await screen.findByLabelText("Message body");
		assert.equal(screen.getAllByRole("tab").length, 1);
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
		await screen.findByLabelText("Locked forwarded message");
		const pane = activePane();
		assert.equal(screen.getAllByRole("tab").length, 2);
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
	const first = await editablePage({ local, draftFolder: "Utkast" });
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
	const { page } = await editablePage({ local, draftFolder: "Utkast" });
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
	const { page } = await editablePage({ local: fixture, draftFolder: "My writing", syncEnabled: true });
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
	const { page, state, drafts } = await editablePage({ local: fixture });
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

it("saves the reviewed input once, blocks double submission and retries only filing", async () => {
	const fixture = draftFixture();
	const { state } = fixture;
	state.sending = true;
	state.outcome = "accepted";
	const gate = Promise.withResolvers<void>();
	state.smtp = gate.promise;
	const { page } = await editablePage({ local: fixture });
	try {
		page.render(<Page />);
		const { screen, user } = page;
		await user.click(await screen.findByLabelText("New mail"));
		const form = within(await screen.findByLabelText("Compose mail"));
		const button = await form.findByRole("button", { name: "Send" });
		await user.click(button);
		await form.findByText(/Add at least one recipient/);
		await user.type(form.getByLabelText("To"), "other@example.org{Enter}");
		await user.click(button);
		await form.findByText(/Send without a subject/);
		assert.equal(state.sends.length, 0);
		await user.click(form.getByText("Keep editing"));
		const subject = form.getByLabelText("Subject");
		await user.type(subject, "Review this");
		fireEvent.keyDown(subject, { key: "Enter", ctrlKey: true });
		await waitFor(() => assert.equal(state.sends.length, 1));
		assert.equal(state.sends[0].subject, "Review this");
		assert.deepEqual(state.sends[0].to, ["other@example.org"]);
		assert.ok((button as HTMLButtonElement).disabled);
		fireEvent.click(button);
		gate.resolve();
		await screen.findByText(/Accepted by mail server/);
		assert.ok(!screen.queryByRole("button", { name: "Send" }));
		await user.click(screen.getByText("Retry filing"));
		await waitFor(() => assert.ok(!screen.queryByLabelText("Compose mail")));
		assert.equal(state.filed, 1);
		assert.equal(state.sends.length, 1);
		assert.deepEqual(page.errors, []);
	} finally {
		gate.resolve();
		await page.close(context);
	}
});
it("keeps a rejected draft editable and an uncertain submission read-only", async () => {
	const fixture = draftFixture();
	const { state } = fixture;
	state.sending = true;
	state.outcome = "rejected";
	const { page } = await editablePage({ local: fixture });
	try {
		page.render(<Page />);
		const { screen, user } = page;
		await user.click(await screen.findByLabelText("New mail"));
		const form = within(await screen.findByLabelText("Compose mail"));
		await user.type(form.getByLabelText("To"), "other@example.org{Enter}");
		await user.type(form.getByLabelText("Subject"), "My note");
		await user.click(form.getByText("Send"));
		await form.findByText(/Not sent\./);
		await user.type(form.getByLabelText("Subject"), " again");
		state.outcome = "unknown";
		await user.click(form.getByText("Send"));
		await screen.findByText("Delivery status unknown");
		assert.equal(state.sends.length, 2);
		assert.equal(state.sends[1].subject, "My note again");
		assert.ok(!screen.queryByRole("button", { name: "Send" }));
		assert.ok(!screen.queryByLabelText("Message body"));
		assert.deepEqual(page.errors, []);
	} finally {
		await page.close(context);
	}
});
