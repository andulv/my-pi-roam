import {
	checkValue,
	defineFacet,
	described,
	forbidden,
	type JsonValue,
	obj,
	type RequestId,
	SessionRequestWrites,
	type Static,
	type ThingId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { conversationKey } from "@earendil-works/pi-roam/v1/harness";
import { chord, RequestSettled, type RequestSettledValue, raiseAsAgents } from "@earendil-works/pi-roam/v1/worker";
import {
	againWhen,
	defineTool,
	managedPart,
	switchesTools,
	thingHarness,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { message } from "./answers.ts";
import { Answer, ASK, Kind, names, Questions, SHOW, source } from "./contract.ts";
import { askDescription, guidance, showDescription } from "./guidance.ts";
import { compile } from "./program.ts";

const params = obj({
	ui: described(source, "OpenUI Lang, starting with root = ... . Group inputs in one Form, Wizard or Questions."),
});
function result(text: string) {
	return { output: [{ type: "text" as const, text }] };
}
function settled({ status, result: reply }: RequestSettledValue) {
	if (status !== "resolved") return result(`The questions were ${status}. No answers were submitted.`);
	if (checkValue(Answer, reply) !== undefined) throw new Error("Unexpected question result.");
	return result(message(reply as Static<typeof Answer>));
}
function checked(ui: string, ask: boolean) {
	try {
		return compile(ui, ask);
	} catch (error) {
		throw new Error(
			`Not shown. Correct the OpenUI program and try again: ${error instanceof Error ? error.message : String(error)}`,
		);
	}
}
// A direct, model-only tool: a code-mode script would time out while the person is deciding.
function askTool(allowed: () => void) {
	return defineTool<typeof params, JsonValue, RequestId>({
		name: ASK,
		direct: true,
		callers: ["model"],
		scope: "main",
		replay: "safe",
		description: askDescription,
		parameters: params,
		async execute({ ui }, api, context) {
			if (api.checkpoint) {
				const signal = await api.readSignal(RequestSettled, api.checkpoint, context);
				if (signal?.kind === "value") return settled(signal.value);
			} else allowed();
			const { form } = checked(ui, true);
			const title = form?.title ?? (form?.kind === "Questions" ? form.questions[0].question : "Questions");
			// A replay raises the same request: Roam keys it by the active invocation. No
			// second user message or in-memory promise, including across worker restarts.
			const receipt = await raiseAsAgents(Questions, { input: { ui, title }, why: "" }, context);
			if (receipt.status !== "open" && receipt.status !== "resolved") return settled({ status: receipt.status });
			return { kind: "sleep", checkpoint: receipt.request, signals: [RequestSettled.key(receipt.request)] };
		},
		async cancel(_, api, context) {
			const request = api.checkpoint;
			if (!request) return;
			await chord(async (ctx) => {
				if (ctx.principal?.kind !== "worker") return;
				const writes = await ctx.get(SessionRequestWrites, { session: ctx.principal.session });
				await writes.withdraw({ request }, ctx);
			}, context);
		},
	});
}
function showTool(allowed: () => void) {
	return defineTool({
		name: SHOW,
		direct: true,
		callers: ["model"],
		scope: "main",
		replay: "safe",
		description: showDescription,
		parameters: params,
		async execute({ ui }, api) {
			allowed();
			checked(ui, false);
			return {
				...result("Shown in chat. Do not repeat the card or assume the person chose anything."),
				details: { conversation: conversationKey(api.conversationId) },
			};
		},
	});
}
export default defineFacet((_host, self) => {
	let current: ThingId | undefined;
	thingHarness(self, Kind, (things) => {
		const held = things.at(-1);
		current = held?.thing;
		const use = held && withTicks(held.ref, "use");
		if (!held || !use) return {};
		const off = use.disabled.value;
		const guard = (name: (typeof names)[number]) => () => {
			if (
				current !== held.thing ||
				held.ref.state.value.kind !== "live" ||
				!held.ref.granted.has("use") ||
				use.disabled.value.includes(name)
			)
				throw forbidden(`${name} is no longer enabled here.`);
		};
		return {
			...managedPart(off),
			again: againWhen([use.disabled], (list) => list.join(",")),
			tools: [
				...(off.includes(ASK) ? [] : [askTool(guard(ASK))]),
				...(off.includes(SHOW) ? [] : [showTool(guard(SHOW))]),
			],
			prompt: [
				{
					key: "openui",
					render: ({ agent }) =>
						guidance(
							agent.tools.some((t) => t.name === ASK),
							agent.tools.some((t) => t.name === SHOW),
						),
				},
			],
		};
	});
	switchesTools(self, Kind, {
		names,
		seed: "OpenUI",
		description: "Use OpenUI for interactive chat replies and user questions. Tool settings.",
		instructions:
			"Use the direct tools show_openui and ask_user_question for cards. This namespace turns them on or off per place.",
	});
});
