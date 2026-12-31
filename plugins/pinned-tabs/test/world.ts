// A Pi with a project of two chats and two documents, and what a person does on its page.
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context, sessionOf } from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { DocumentKind } from "@earendil-works/pi-roam/v1/markdown-documents";
import { makeThing, makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	ids,
	type OpenedPage,
	openPage,
	owner,
	TEST_MODEL_PROVIDER,
	testModelProvider,
	type Viewport,
} from "@earendil-works/pi-roam/v1/testing";

/** `PINNED_WITH`: folders of other plugins to run beside this one, comma separated. */
const plugins = [
	fileURLToPath(new URL("../", import.meta.url)),
	TEST_MODEL_PROVIDER,
	...(process.env.PINNED_WITH?.split(",") ?? []),
];
export const WIDE: Viewport = { width: 1600, height: 950, phone: false };

export async function world(why: string, viewport = WIDE) {
	const page = await openPage({ plugins, as: owner, viewport, ownServer: why }, context);
	const { server, browser } = page;
	const by = { kind: "person", person: page.as.person } as const;
	const { pi, home } = await server.host.root(async (ctx) => {
		const things = await ctx.get(Things, {});
		const pi = await things.pi({}, ctx);
		const input = { folder: ids.folder(process.cwd()) };
		return {
			pi,
			home: (await makeWorkspace(things, Project, { workspace: pi, name: "Home", input, by }, ctx)).workspace,
		};
	}, context);
	const provider = await testModelProvider(server, { workspace: home, by: page.as, script: ["Hello."] }, context);
	const model = { provider, model: ids.model("faux-1"), thinking: "off" } as const;
	const made = await server.host.root(async (ctx) => {
		const things = await ctx.get(Things, {});
		const session = async (name: string) =>
			sessionOf(
				(await makeWorkspace(things, SessionWorkspace, { workspace: home, name, input: { model }, by }, ctx))
					.workspace,
			);
		const document = async (name: string) =>
			(await makeThing(things, DocumentKind, { workspace: home, name, input: {}, by }, ctx)).thing;
		return {
			alpha: await session("Alpha"),
			beta: await session("Beta"),
			notes: await document("Notes"),
			plan: await document("Plan"),
		};
	}, context);
	return { page, browser, ...made, url: `/w/${pi}/${home}/${made.alpha}?app=pi.coding.app` };
}

export async function shot(browser: OpenedPage["browser"], name: string) {
	if (process.env.PI_ROAM_SHOTS) await browser.screenshot(`${process.env.PI_ROAM_SHOTS}/${name}.png`);
}

export const row = (id: string) => `[data-coding-rail] a[data-coding-row="${id}"]`;
export const thing = (id: string) => `[data-coding-rail] a[data-coding-thing="${id}"]`;
export const pinned = "[data-pinned-panes]";
export const main = "[data-coding-app] > main";
export const inMain = "[data-coding-area]";
export const chatField = "[data-composer-field] [data-message]";

const KEYS: Record<string, { readonly code: string; readonly vk: number }> = {
	";": { code: "Semicolon", vk: 186 },
	p: { code: "KeyP", vk: 80 },
	Enter: { code: "Enter", vk: 13 },
};
const CTRL = 2;

/** Runs `test` on a page of its own and checks at its end that nothing failed on it or on its server. */
export async function onPage(
	why: string,
	test: (at: Awaited<ReturnType<typeof world>> & ReturnType<typeof person>) => Promise<void>,
	viewport?: Viewport,
): Promise<void> {
	const at = await world(why, viewport);
	try {
		await test({ ...at, ...person(at.browser) });
		assert.deepEqual(at.browser.errors, []);
		assert.deepEqual(at.page.server.errors, []);
	} catch (error) {
		await shot(at.browser, `failed-${why.replaceAll(" ", "-")}`);
		throw error;
	} finally {
		await at.page.close(context);
	}
}

function person(browser: OpenedPage["browser"]) {
	/** Waits until the tabs in `within` are exactly these, by the names they show. */
	const tabs =
		(within: string) =>
		(...names: string[]) =>
			browser.wait(
				`JSON.stringify([...document.querySelectorAll('${within} [data-pane-tab]')].map((tab) => tab.innerText.trim())) === ${JSON.stringify(JSON.stringify(names))}`,
			);
	const pick = (item: string) =>
		browser.wait(`(() => {
			const found = [...document.querySelectorAll("[role=menuitem]")].find((each) => each.innerText.trim() === ${JSON.stringify(item)});
			found?.click();
			return !!found;
		})()`);
	return {
		pinnedTabs: tabs(pinned),
		mainTabs: tabs(inMain),
		/** A key; `;` with Ctrl, the first step of the pane keys. */
		press: async (...keys: string[]) => {
			for (const key of keys)
				for (const type of ["keyDown", "keyUp"]) {
					const { code, vk } = KEYS[key]!;
					const modifiers = key === ";" ? CTRL : 0;
					await browser.call("Input.dispatchKeyEvent", { type, key, code, windowsVirtualKeyCode: vk, modifiers });
				}
		},
		/** Opens the side view `title` from the "+" after the chat's tab. */
		add: async (title: string) => {
			await browser.click(`${inMain} [data-pane-group-end] button`);
			await pick(title);
		},
		rowMenu: async (id: string, item: string) => {
			const { x, y, height } = await browser.box(row(id));
			for (const type of ["mousePressed", "mouseReleased"])
				await browser.call("Input.dispatchMouseEvent", {
					type,
					x: x + 60,
					y: y + height / 2,
					button: "right",
					clickCount: 1,
				});
			await pick(item);
		},
	};
}
