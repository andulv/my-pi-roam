// A real Pi server with the plugin and a stand-in for Google, and what a person does there to connect an account.
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import {
	type Ctx,
	BACKGROUND_CONTEXT as context,
	type FolderPath,
	idOf,
	type PiRoamPrincipal,
	type Reference,
	type SessionId,
	sessionOf,
	type ThingId,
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
import { NEXT_PATH, Registration } from "catherder-google-auth/contract";
import { type AccountId, AccountKind } from "../contract.ts";
import type { Access } from "../services.ts";
import { CLIENT, FakeGoogle, viewClient, webClient } from "./fake-google.ts";

export const ROOT = fileURLToPath(new URL("../", import.meta.url));
export const AUTH = fileURLToPath(new URL("../../google-auth/", import.meta.url));
type Client = Awaited<ReturnType<TestServer["client"]>>;
type Held = Reference<typeof AccountKind.contract>;

export async function startPi(plugins: readonly string[] = [AUTH]) {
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
	const origin = `http://127.0.0.1:${server.port}`;
	const callback = `${origin}/x/pi.auth/callback`;
	const registration = (thing: ThingId) => client.hold(Registration.contract, { workspace: pi, thing }, context);
	async function makeRegistration(name: string) {
		await server.host.root(
			async (ctx) =>
				until(
					(await ctx.get(OneThing, { kind: FileVaultKind.name })).thing,
					(id) => id !== "",
					within("Pi Secrets", ctx),
				),
			context,
		);
		const place = client.hold(Workspace, { workspace: pi }, context);
		await until(place.state, () => place.makeThing !== undefined, within("Make in Pi", context));
		return (await place.makeThing!({ kind: Registration.name, name, input: {} }, context)).thing;
	}
	async function setUp(file = CLIENT, agentMarked = true) {
		const id = await makeRegistration(agentMarked ? "Drive agents" : "Drive view");
		const ref = registration(id);
		await until(ref.state, ({ kind }) => kind === "live", within("the client", context));
		const result = await ref.setClient!({ file: new TextEncoder().encode(file), agentMarked }, context);
		assert.equal(result.error, "");
		return id;
	}
	/** Clients as Google wants them: one for agents, and the Drive view's own. */
	async function setUpBoth() {
		const agents = await setUp(webClient(callback));
		const view = await setUp(viewClient(callback, origin + NEXT_PATH), false);
		return { agents, view };
	}
	/** Signs in as a person does: opens Google's page, agrees, and comes back to Pi's own address. */
	async function authorize(ref: Held, access: Access[], selection?: { agents: string; view: string }, as = client) {
		await until(ref.state, ({ kind }) => kind === "live", within("the account", context));
		if (!selection) {
			const { choices } = await ref.registrations!({}, context);
			const agents = choices.filter((one) => one.agentMarked);
			assert.equal(agents.length, 1, "one choice for agents");
			selection = { agents: agents[0]!.id, view: "" };
		}
		const attempt = await ref.startSignIn!({ method: "oauth", access, ...selection }, context);
		const signIn = as.hold(CredentialSignIn, {}, context);
		const notices: URL[] = [];
		const pages: URL[] = [];
		for (;;) {
			const unseen = (url: string) => !notices.some((one) => one.href === url);
			const now = await until(
				signIn.attempt,
				(state) =>
					state?.attempt === attempt &&
					(state.status !== "working" || state.notices.some((one) => one.type === "auth_url" && unseen(one.url))),
				within("Google's address or the end of sign-in", context),
			);
			if (now?.status === "done") return { attempt, address: notices[0]!, notices, pages };
			if (now?.status !== "working") throw new Error(JSON.stringify(now));
			const notice = now.notices.find((one) => one.type === "auth_url" && unseen(one.url));
			assert.ok(notice?.type === "auth_url");
			notices.push(new URL(notice.url));
			// Two Web clients may route directly from one consent to the next. Otherwise Pi opens each in turn.
			for (let at = google.agree(notice.url); ; ) {
				assert.equal(new URL(at).origin, origin, "only visit the test Pi");
				const page = await fetch(at, { redirect: "manual" });
				if (page.status !== 302) {
					assert.equal(page.status, 200);
					break;
				}
				const on = page.headers.get("location") ?? "";
				pages.push(new URL(on));
				at = on.startsWith("https://accounts.google.com/") ? google.agree(on) : on;
			}
		}
	}
	async function connect(...args: Parameters<typeof authorize>) {
		const signed = await authorize(...args);
		await args[0].finishSignIn!({ attempt: signed.attempt }, context);
		return signed;
	}
	const connected = async (access: Access[] = ["drive", "docs"]) => {
		const agents = await setUp();
		const thing = await account();
		const ref = hold(thing);
		await connect(ref, access, { agents, view: "" });
		await until(ref.info!, ({ status }) => status === "connected", within("the grant", context));
		return { ref, thing, agents };
	};
	const connectedBoth = async (access: Access[] = ["drive", "docs"]) => {
		const selection = await setUpBoth();
		const thing = await account();
		const ref = hold(thing);
		const { pages } = await connect(ref, access, selection);
		await until(ref.info!, ({ view }) => view === "connected", within("the grants", context));
		return { ref, thing, pages, selection };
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

	const drive = {
		google,
		registration,
		makeRegistration,
		callback,
		server,
		pi,
		ann,
		client,
		account,
		hold,
		setUp,
		setUpBoth,
		authorize,
		connect,
		connected,
		connectedBoth,
	};
	return { ...drive, asAnn, asServer, project, sessionRunning, mainOf, write };
}
export type Pi = Awaited<ReturnType<typeof startPi>>;
