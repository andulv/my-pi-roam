import assert from "node:assert/strict";
import { it } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { DocumentKind } from "@earendil-works/pi-roam/v1/markdown-documents";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import { pageStandIns } from "@earendil-works/pi-roam/v1/testing/page";
import { useRegistry } from "@earendil-works/pi-roam/v1/web";
import { type PaneId, PaneLayout, paneTree } from "@earendil-works/pi-roam/v1/web/layout";
import { ComposerParts, type SessionSide, SessionSideProvider } from "@earendil-works/pi-roam/v1/web/transcript";
import { waitFor } from "@testing-library/dom";
import { chatTab, listen } from "../bridge.ts";
import web from "../web.tsx";

const session = ids.session("session");
const id = ids.thing("doc", DocumentKind);
function ComposerControls() {
	const parts = useRegistry(ComposerParts);
	return (
		<>
			{Array.from(parts?.values() ?? []).map(({ value }) => {
				if (value.slot !== "controls" || !value.part.startsWith("catherder.pinned-tabs")) return null;
				const Part = value.component;
				return (
					<Part
						key={value.part}
						where={{ workspace: session, session, conversation: ids.conversation("1") }}
						focus={() => {}}
						insert={() => {}}
					/>
				);
			})}
		</>
	);
}
it("pins on the built-in desktop Chat tab and only redirects eligible content while pinned", async () => {
	const opened: unknown[] = [];
	const side: SessionSide = {
		area: "test",
		open: (...args: unknown[]) => {
			opened.push(args);
		},
	};
	const page = await pageStandIns(
		{
			tree: {
				workspace: ids.workspace("pi"),
				name: "Root",
				kind: ids.kind("pi.things.pi"),
				things: [{ thing: id, kind: DocumentKind.name, name: "Notes", ticks: ["read"] }],
				children: [{ workspace: session, kind: ids.kind("pi.sessions.session"), name: "Chat" }],
			},
			builtIns: ["things", "transcript", "preferences", "mentions", "layout", "markdown-documents"],
			facets: [{ name: "catherder.pinned-tabs", facet: web }],
			address: `/w/${session}`,
		},
		context,
	);
	const t = "transcript" as PaneId;
	try {
		page.render(
			<div data-coding-app="desktop">
				<nav data-coding-rail="">
					<a data-coding-thing={id} href="#doc">
						<span>Notes</span>
					</a>
				</nav>
				<div data-coding-area="">
					<PaneLayout
						panes={[
							{
								pane: t,
								title: "Chat",
								closable: false,
								content: (
									<SessionSideProvider value={side}>
										<ComposerControls />
									</SessionSideProvider>
								),
							},
						]}
						tree={paneTree([t])}
						focused={t}
						onChange={() => {}}
						onFocus={() => {}}
						onClose={() => {}}
					/>
				</div>
			</div>,
		);
		const pin = await page.screen.findByRole("button", { name: "Keep chat visible" });
		assert.ok(pin.closest('[data-pane-tab="transcript"]'));
		assert.equal(pin.getAttribute("aria-pressed"), "false");
		await page.user.click(pin);
		await waitFor(() => assert.equal(pin.getAttribute("aria-pressed"), "true"));
		const note = page.screen.getByText("Notes");
		// Prevent browser navigation in the test after the app gets its click. Observe whether it was already prevented.
		const press = () => {
			let intercepted = false;
			const stop = (e: MouseEvent) => {
				intercepted = e.defaultPrevented;
				e.preventDefault();
			};
			document.querySelector("[data-coding-app]")!.parentElement!.addEventListener("click", stop, { once: true });
			note.click();
			return intercepted;
		};
		await waitFor(() => assert.ok(press()));
		assert.deepEqual(opened, [[id, { pending: true }]]);
		await page.user.click(pin);
		await waitFor(() => assert.equal(pin.getAttribute("aria-pressed"), "false"));
		assert.equal(press(), false);
		assert.equal(opened.length, 1);
	} finally {
		await page.close(context);
	}
});
it("leaves modified clicks, other destinations, and mobile layouts alone", () => {
	const app = document.createElement("div");
	app.dataset.codingApp = "desktop";
	app.innerHTML = `<nav data-coding-rail><a data-coding-thing="${id}"><span>Notes</span></a><a data-coding-thing="other">Settings</a></nav><div data-coding-area><div data-pane-tabs><span data-active data-pane-tab="transcript"></span></div><div data-pane-body data-pane="transcript"><b></b></div></div>`;
	document.body.append(app);
	try {
		const marker = app.querySelector("b");
		const tab = chatTab(marker);
		assert.ok(tab);
		const opened: string[] = [];
		const off = listen(tab, new Set([id]), (id) => opened.push(id));
		const doc = app.querySelector("a")!;
		for (const arg of [{ metaKey: true }, { button: 1 }, { ctrlKey: true }, { shiftKey: true }, { altKey: true }])
			doc.dispatchEvent(new window.MouseEvent("click", { bubbles: true, cancelable: true, ...arg }));
		app.querySelectorAll("a")[1].click();
		assert.deepEqual(opened, []);
		doc.click();
		assert.deepEqual(opened, [id]);
		off?.();
		doc.click();
		assert.equal(opened.length, 1);
		app.dataset.codingApp = "phone";
		assert.equal(chatTab(marker), null);
	} finally {
		app.remove();
	}
});
