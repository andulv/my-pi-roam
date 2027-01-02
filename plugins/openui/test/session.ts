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
	ids,
	owner,
	TEST_MODEL_PROVIDER,
	type TestServer,
	testModelProvider,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import type { ConversationView } from "@earendil-works/pi-roam/v1/web";
export const plugins = [fileURLToPath(new URL("../", import.meta.url)), TEST_MODEL_PROVIDER];
export async function setup(server: TestServer, calls: [string, string][]) {
	const add = await project(server);
	return add("OpenUI", calls);
}
export async function project(server: TestServer) {
	const user = await owner(server, context);
	const by = { kind: "person", person: user.person } as const;
	const { pi, home } = await server.host.root(async (ctx) => {
		const things = await ctx.get(Things, {});
		const pi = await things.pi({}, ctx);
		const made = await makeWorkspace(
			things,
			Project,
			{ workspace: pi, name: "Home", input: { folder: ids.folder(process.cwd()) }, by },
			ctx,
		);
		return { pi, home: made.workspace };
	}, context);
	return async (name: string, calls: [string, string][]) => {
		const script = [...calls.map(([tool, ui]) => callAnswer(tool, { ui })), "Thanks for the input."];
		const provider = await testModelProvider(
			server,
			{ workspace: home, by: user, script, name: `Provider for ${name}` },
			context,
		);
		const model = { provider, model: ids.model("faux-1"), thinking: "off" } as const;
		const session = await server.host.root(
			async (ctx) =>
				sessionOf(
					(
						await makeWorkspace(
							await ctx.get(Things, {}),
							SessionWorkspace,
							{ workspace: home, name, input: { model }, by },
							ctx,
						)
					).workspace,
				),
			context,
		);
		const client = await server.client(user, context);
		const send = () =>
			client.root(async (ctx) => {
				const send = withTicks(await mainOf(session, ctx), "send")!;
				await send.submit({ parts: ["Help me decide."], whenBusy: "steer", requestId: uuidv7() }, ctx);
			}, context);
		return { session, name, user, client, send, url: `/w/${pi}/${home}/${session}?app=pi.coding.app` };
	};
}
export async function mainOf(session: SessionId, ctx: Ctx<PiRoamPrincipal>) {
	const things = await ctx.get(ThingsList, { workspace: session, kind: AgentKind.name, from: "" });
	const [row] = (await until(things.list, (list) => list.rows.length > 0, within("the agent", ctx))).rows;
	const agent = await ctx.get(AgentKind.contract, { workspace: session, thing: idOf(AgentKind, row!)! });
	const conversation = (await until(agent.main, (key) => key !== null, within("main conversation", ctx)))!;
	return ctx.get(AgentConversation, { session, conversation });
}
export async function waitFor(session: SessionId, ctx: Ctx<PiRoamPrincipal>, kind: string) {
	const read = withTicks(await mainOf(session, ctx), "read")!;
	const view = (await until(
		read.view,
		(v) => (v as ConversationView | null)?.entries.some((e) => e.kind === kind) ?? false,
		within(kind, ctx),
	)) as ConversationView;
	return view.entries;
}
