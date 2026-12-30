// A real Pi server with the plugin and a stand-in for Google, and what a person does there to connect an account.
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import {
	BACKGROUND_CONTEXT as context,
	type KindName,
	type PiRoamPrincipal,
	type Reference,
	until,
	Workspace,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { CredentialSignIn } from "@earendil-works/pi-roam/v1/auth";
import { FileVaultKind } from "@earendil-works/pi-roam/v1/secrets";
import { OneThing } from "@earendil-works/pi-roam/v1/server";
import { owner, type TestServer, testServer, thingsStore, within } from "@earendil-works/pi-roam/v1/testing";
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
	const pi: WorkspaceId = (await thingsStore(server.host, context)).pi;
	const ann = await owner(server, context);
	const client = await server.client(ann, context);

	async function account(): Promise<AccountId> {
		const place = client.hold(Workspace, { workspace: pi }, context);
		await until(place.state, () => place.makeThing !== undefined, within("Make in Pi", context));
		return (await place.makeThing!({ kind: AccountKind.name, name: "Google", input: {} }, context)).thing as AccountId;
	}
	const hold = (thing: AccountId, as: Client = client) => as.hold(AccountKind.contract, { workspace: pi, thing }, context);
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
			(now) => now?.status === "ended" || (now?.status === "working" && now.prompt !== null && now.notices.length > 0),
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
	const close = async () => {
		await server.close(context);
		google.stop();
	};
	return { google, server, pi, ann, client, account, hold, setUp, connect, connected, close };
}
export type Pi = Awaited<ReturnType<typeof startPi>>;
