// A real Pi server with the plugin and a stand-in for Google, and what a person does there to connect an account.
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import {
	type Ctx,
	BACKGROUND_CONTEXT as context,
	type FolderPath,
	idOf,
	type KindName,
	type PiRoamPrincipal,
	type Reference,
	type SessionId,
	sessionOf,
	ThingsList,
	until,
	uuidv7,
	Workspace,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { CredentialSignIn } from "@earendil-works/pi-roam/v1/auth";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { FileVaultKind } from "@earendil-works/pi-roam/v1/secrets";
import { makeWorkspace, OneThing, Things } from "@earendil-works/pi-roam/v1/server";
import { AgentConversation, AgentKind, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	callAnswer,
	ids,
	owner,
	type TestServer,
	testModelProvider,
	testServer,
	thingsStore,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import { type AccountId, AccountKind, ClientKind } from "../contract.ts";
import type { Access } from "../services.ts";
import { CLIENT, FakeGoogle } from "./fake-google.ts";

export const ROOT = fileURLToPath(new URL("../", import.meta.url));
type Client = Awaited<ReturnType<TestServer["client"]>>;
type Held = Reference<typeof AccountKind.contract>;

export async function startPi(plugins: readonly string[] = []) {
	const google = new FakeGoogle();
	google.start();
	const server = await testServer({ plugins: [ROOT, ...plugins] }, context);
	const close = async () => {
		await server.close(context);
		google.stop();
	};
	return { ...(await personOn(server, google)), close };
}

/** What the owner of `server` does with a Google account. */
export async function personOn(server: TestServer, google: FakeGoogle) {
	const pi: WorkspaceId = (await thingsStore(server.host, context)).pi;
	const ann = await owner(server, context);
	const client = await server.client(ann, context);

	async function account(name = "Google"): Promise<AccountId> {
		const place = client.hold(Workspace, { workspace: pi }, context);
		await until(place.state, () => place.makeThing !== undefined, within("Make in Pi", context));
		return (await place.makeThing!({ kind: AccountKind.name, name, input: {} }, context)).thing as AccountId;
	}
	const hold = (thing: AccountId, as: Client = client) =>
		as.hold(AccountKind.contract, { workspace: pi, thing }, context);
	async function setUp(as: PiRoamPrincipal = ann, file = CLIENT) {
		const thing = await server.host.root(async (ctx) => {
			const seeded = async (kind: KindName) =>
				until((await ctx.get(OneThing, { kind })).thing, (id) => id !== "", within("a seeded thing", ctx));
			await seeded(FileVaultKind.name);
			return seeded(ClientKind.name);
		}, context);
		const ref = (await server.client(as, context)).hold(ClientKind.contract, { workspace: pi, thing }, context);
		await until(ref.state, ({ kind }) => kind === "live", within("the client", context));
		return ref.setClient?.({ file }, context);
	}
	/** Signs in as a person does: opens Google's page, agrees, and comes back to Pi's own address. */
	async function connect(ref: Held, access: Access[], paste = false) {
		await until(ref.state, ({ kind }) => kind === "live", within("the account", context));
		const attempt = await ref.startSignIn!({ method: "oauth", access }, context);
		const signIn = client.hold(CredentialSignIn, {}, context);
		const asked = await until(
			signIn.attempt,
			(now) =>
				now?.status === "ended" || (now?.status === "working" && now.prompt !== null && now.notices.length > 0),
			within("Google's address", context),
		);
		if (asked?.status !== "working") throw new Error(JSON.stringify(asked));
		const notice = asked.notices.find((one) => one.type === "auth_url");
		const back = google.agree(notice?.type === "auth_url" ? notice.url : "");
		if (paste) await signIn.answer({ prompt: asked.prompt!.prompt, value: back }, context);
		else assert.equal((await fetch(back)).status, 200);
		const ended = await until(
			signIn.attempt,
			(now) => now?.status === "done" || now?.status === "ended",
			within("the sign-in", context),
		);
		if (ended?.status !== "done") throw new Error(JSON.stringify(ended));
		await ref.finishSignIn!({ attempt }, context);
		return { address: new URL(notice?.type === "auth_url" ? notice.url : ""), back };
	}
	const connected = async (access: Access[] = ["drive", "docs"]) => {
		await setUp();
		const thing = await account();
		const ref = hold(thing);
		await connect(ref, access);
		await until(ref.info!, ({ status }) => status === "connected", within("the grant", context));
		return { ref, thing };
	};
	const asServer = <T>(fn: (ctx: Ctx<PiRoamPrincipal>) => Promise<T>): Promise<T> => server.host.root(fn, context);
	const asAnn = <T>(fn: (ctx: Ctx<PiRoamPrincipal>) => Promise<T>): Promise<T> => client.root(fn, context);
	const by = { kind: "person", person: ann.person } as const;
	const project = (folder: string) =>
		asServer(async (ctx) => {
			const made = { workspace: pi, name: "Home", input: { folder: folder as FolderPath }, by };
			return (await makeWorkspace(await ctx.get(Things, {}), Project, made, ctx)).workspace;
		});
	/** A session in `home` whose agent runs `code` each time somebody writes to it, and then says `words`. */
	async function sessionRunning(home: WorkspaceId, code: string, words = "Done."): Promise<SessionId> {
		const once = [callAnswer("codemode", { code }), words];
		const script = [...once, ...once, ...once];
		const provider = await testModelProvider(server, { workspace: home, by: ann, script }, context);
		const model = { provider, model: ids.model("faux-1"), thinking: "off" } as const;
		return asServer(async (ctx) => {
			const made = { workspace: home, name: "Errands", input: { model }, by };
			return sessionOf((await makeWorkspace(await ctx.get(Things, {}), SessionWorkspace, made, ctx)).workspace);
		});
	}
	async function mainOf(session: SessionId, ctx: Ctx<PiRoamPrincipal>) {
		const things = await ctx.get(ThingsList, { workspace: session, kind: AgentKind.name, from: "" });
		const [row] = (await until(things.list, (list) => list.rows.length > 0, within("the agent", ctx))).rows;
		const agent = await ctx.get(AgentKind.contract, { workspace: session, thing: idOf(AgentKind, row!)! });
		const conversation = (await until(agent.main, (key) => key !== null, within("the main conversation", ctx)))!;
		return ctx.get(AgentConversation, { session, conversation });
	}
	const write = (session: SessionId, text: string) =>
		asAnn(async (ctx) => {
			const send = withTicks(await mainOf(session, ctx), "send")!;
			await send.submit({ parts: [text], whenBusy: "steer", requestId: uuidv7() }, ctx);
		});

	const drive = { google, server, pi, ann, client, account, hold, setUp, connect, connected };
	return { ...drive, asAnn, asServer, project, sessionRunning, mainOf, write };
}
export type Pi = Awaited<ReturnType<typeof startPi>>;
