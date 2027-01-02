import assert from "node:assert/strict";
import { it } from "node:test";
import { BACKGROUND_CONTEXT as context, Request, RequestInbox, until, withTicks } from "@earendil-works/pi-roam/v1";
import { testHarness, testServer, within } from "@earendil-works/pi-roam/v1/testing";
import { fauxAssistantMessage, fauxText, fauxToolCall } from "@earendil-works/pi-roam/v1/worker";
import { ASK, SHOW } from "../contract.ts";
import { mainOf, plugins, setup, waitFor } from "./session.ts";

const simple = `root = Questions([Question("target", "Where first?", ["Staging", "Production"], false, true)])`;

it("parks the actual tool, rejects invalid answers, survives restart and resumes the original call once", async () => {
	let server = await testServer({ plugins }, context);
	try {
		const { session, client, send, user } = await setup(server, [[ASK, simple]]);
		await send();
		const request = await client.root(async (ctx) => {
			const entries = await waitFor(session, ctx, "pi.things.request");
			assert.equal(entries.filter((e) => e.kind === "pi.tool-result").length, 0);
			const inbox = await ctx.get(RequestInbox, {});
			const [{ request }] = (await inbox.actionablePage({ limit: 10 }, ctx)).rows;
			await assert.rejects(
				(await ctx.get(Request, { request })).answer!(
					{ answer: { cancelled: false, action: "Submit", values: { target: "" } } },
					ctx,
				),
			);
			return request;
		}, context);
		server = await server.restart(context);
		await (await server.client(user, context)).root(async (ctx) => {
			await (await ctx.get(Request, { request })).answer!(
				{ answer: { cancelled: false, action: "Submit", values: { target: "Staging" }, comment: "Small first" } },
				ctx,
			);
			const entries = await waitFor(session, ctx, "pi.tool-result");
			assert.equal(entries.filter((e) => e.kind === "pi.things.request").length, 1);
			assert.ok(!entries.some((e) => e.kind === "pi.things.request-status"));
			const message = entries.find((e) => e.kind === "pi.tool-result")?.model?.[0];
			assert.ok(message?.role === "toolResult");
			assert.equal(
				message.content[0].type === "text" && message.content[0].text,
				"Submit\ntarget: Staging\ncomment: Small first",
			);
		}, context);
	} finally {
		await server.close(context);
	}
});

it("Stop withdraws the request rather than leaving a stale Inbox entry", async () => {
	const server = await testServer({ plugins }, context);
	try {
		const { session, client, send } = await setup(server, [[ASK, simple]]);
		await send();
		await client.root(async (ctx) => {
			await waitFor(session, ctx, "pi.things.request");
			const inbox = await ctx.get(RequestInbox, {});
			const watching = await inbox.revision.watch(ctx);
			try {
				const [row] = (await inbox.actionablePage({ limit: 10 }, ctx)).rows;
				assert.ok(row);
				await withTicks(await mainOf(session, ctx), "stop")!.abort(ctx);
				for (;;) {
					const before = inbox.revision.value;
					if (!(await inbox.actionablePage({ limit: 10 }, ctx)).rows.length) break;
					await until(inbox.revision, (now) => now !== before, within("the withdrawal", ctx));
				}
			} finally {
				await watching.stop();
			}
		}, context);
	} finally {
		await server.close(context);
	}
});

it("keeps the model prompt brief and points to on-demand OpenUI docs; invalid forms return feedback", async () => {
	const server = await testServer({ plugins }, context);
	try {
		const harness = await testHarness(server, { plugins: plugins.slice(0, 1) }, context);
		try {
			harness.respond([
				fauxAssistantMessage([fauxToolCall(ASK, { ui: 'root = TextContent("No controls")' })], {
					stopReason: "toolUse",
				}),
				fauxAssistantMessage([fauxText("I need a control.")]),
			]);
			assert.equal((await harness.ask("Decide", context)).status, "done");
			const instructions = harness.sections().get("openui") ?? "";
			assert.ok(instructions.length <= 400, "Keep the OpenUI section within ~100 tokens");
			assert.doesNotMatch(instructions, /Slider\(|QuestionOption\(/);
			assert.match(
				harness.sections().get("codemode") ?? "",
				/catherder__openui__tools: .*interactive chat replies and user questions/,
			);
			for (const token of [ASK, SHOW, "sliders", "wizard", 'pi__docs__tools__read({doc:"catherder.openui"})'])
				assert.ok(instructions.includes(token), `Missing ${token} from ${[...harness.sections().keys()]}`);
			assert.equal(harness.results()[0].isError, true);
			assert.match(harness.results()[0].text, /Not shown.*Form or Wizard/);
		} finally {
			await harness.close(context);
		}
	} finally {
		await server.close(context);
	}
});
