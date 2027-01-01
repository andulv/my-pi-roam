// A full page: the row needs a real script's saved result, its worker and the transcript around it.
import assert from "node:assert/strict";
import { it } from "node:test";
import { fileURLToPath } from "node:url";
import {
	type Ctx,
	BACKGROUND_CONTEXT as context,
	idOf,
	type PiRoamPrincipal,
	type SessionId,
	sessionOf,
	ThingsList,
	until,
	uuidv7,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { AgentConversation, AgentKind, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	callAnswer,
	DESKTOP,
	ids,
	openPage,
	owner,
	TEST_MODEL_PROVIDER,
	testModelProvider,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import type { ConversationView } from "@earendil-works/pi-roam/v1/web";
import { SEND, SentMessages } from "../contract.ts";

const plugins = [fileURLToPath(new URL("../", import.meta.url)), TEST_MODEL_PROVIDER];

async function conversation(session: SessionId, ctx: Ctx<PiRoamPrincipal>) {
	const things = await ctx.get(ThingsList, { workspace: session, kind: AgentKind.name, from: "" });
	const [row] = (await until(things.list, (list) => list.rows.length > 0, within("the agent", ctx))).rows;
	const agent = await ctx.get(AgentKind.contract, { workspace: session, thing: idOf(AgentKind, row!)! });
	const main = (await until(agent.main, (key) => key !== null, within("main conversation", ctx)))!;
	return ctx.get(AgentConversation, { session, conversation: main });
}

it("shows a message to another session whole, from its saved call, and after a reload", async () => {
	const page = await openPage({ plugins, as: owner, viewport: DESKTOP, ownServer: "Sent messages" }, context);
	const { browser, server } = page;
	try {
		const user = await owner(server, context);
		const by = { kind: "person", person: user.person } as const;
		const { pi, home } = await server.host.root(async (ctx) => {
			const things = await ctx.get(Things, {});
			const root = await things.pi({}, ctx);
			const input = { folder: ids.folder(process.cwd()) };
			const made = await makeWorkspace(things, Project, { workspace: root, name: "Home", input, by }, ctx);
			return { pi: root, home: made.workspace };
		}, context);
		const add = async (name: string, script: string[]) => {
			const provider = await testModelProvider(
				server,
				{ workspace: home, by: user, script, name: `Provider for ${name}` },
				context,
			);
			const input = { model: { provider, model: ids.model("faux-1"), thinking: "off" } as const };
			return server.host.root(async (ctx) => {
				const things = await ctx.get(Things, {});
				return sessionOf(
					(await makeWorkspace(things, SessionWorkspace, { workspace: home, name, input, by }, ctx)).workspace,
				);
			}, context);
		};
		const receiver = await add("Receiver", ["Noted."]);
		const message = `Please check "this".\n\n${"Some detail. ".repeat(120)}\n\nThe very last words.`;
		// Built in the script, so its source doesn't hold the message either.
		const code = `await tools.${SEND}({ session: ${JSON.stringify(receiver)}, message: ${JSON.stringify(message)}.split("").join("") });`;
		const sender = await add("Sender", [callAnswer("codemode", { code }), "I asked them."]);
		await browser.call("Page.addScriptToEvaluateOnNewDocument", {
			source: `window.reports = []; const log = console.error;
				console.error = (...all) => { window.reports.push(all.map((x) => x?.error?.message ?? String(x)).join(" ")); log(...all); };`,
		});
		await page.open(`/w/${pi}/${home}/${sender}?app=pi.coding.app`);
		const client = await server.client(user, context);
		await client.root(async (ctx) => {
			const send = withTicks(await conversation(sender, ctx), "send")!;
			await send.submit({ parts: ["Ask the other session."], whenBusy: "steer", requestId: uuidv7() }, ctx);
		}, context);

		const row = `document.querySelector("[data-chat-sent]")`;
		const whole = async () => {
			await browser.wait(`!!${row}?.textContent.includes("The very last words.")`);
			await browser.wait(`!!${row}?.querySelector("time[datetime]")`);
			await browser.wait(`${row}.querySelector("a[href]")?.textContent === "To Receiver"`);
			assert.ok(String(await browser.evaluate(`${row}.querySelector("a").href`)).includes(receiver));
			assert.equal(await browser.evaluate(`document.querySelectorAll("[data-chat-sent]").length`), 1);
		};
		await browser.wait(`document.body.innerText.includes("I asked them.")`);
		await whole();
		// Nothing of the page's memory left: only the saved call has the text.
		await page.open(`/w/${pi}/${home}/${sender}?app=pi.coding.app`);
		await whole();
		// Long messages start collapsed, as received ones do.
		const more = `${row}.querySelector("button[aria-expanded]")`;
		await browser.wait(`${more}?.textContent === "Show more"`);
		if (process.env.PI_ROAM_SHOTS) await browser.screenshot(`${process.env.PI_ROAM_SHOTS}/sent.png`);

		// The lookup answers sends only, never another tool's arguments.
		await client.root(async (ctx) => {
			const read = withTicks(await conversation(sender, ctx), "read")!;
			const view = (await until(read.view, (v) => v !== null, within("the view", ctx))) as ConversationView;
			const script = view.entries.flatMap((entry) => {
				const said = entry.model?.[0];
				return said?.role === "assistant" ? said.content.filter((part) => part.type === "toolCall") : [];
			})[0]!;
			const { find } = withTicks(await ctx.get(SentMessages, { session: sender }), "read")!;
			const found = await find({ call: `${script.id}/c1` }, ctx);
			assert.equal(found?.message, message);
			assert.equal(found?.to, receiver);
			assert.equal(await find({ call: script.id }, ctx), null);
			assert.equal(await find({ call: "missing/c1" }, ctx), null);
		}, context);
		// Replacing the built-in card is reported once per page load; nothing else may be.
		assert.deepEqual(await browser.evaluate("window.reports"), [`chord page: "${SEND}" is contributed twice`]);
	} finally {
		await page.close(context);
	}
});
