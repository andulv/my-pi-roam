// A real Drive account, including cached access, must depend on the authorizing person's continued Use of the
// registration. Drive must also be installable without the registration provider.
import assert from "node:assert/strict";
import { mkdir, symlink } from "node:fs/promises";
import { join } from "node:path";
import { describe, it } from "node:test";
import { BACKGROUND_CONTEXT as context, type ThingId, until } from "@earendil-works/pi-roam/v1";
import { ServerRuntime } from "@earendil-works/pi-roam/v1/server";
import { person, thingsStore, within } from "@earendil-works/pi-roam/v1/testing";
import { NEXT_PATH, Registration } from "catherder-google-auth/contract";
import { AccountKind } from "../contract.ts";
import { CLIENT, webClient } from "./fake-google.ts";
import { AUTH, type Pi, startPi } from "./pi.ts";

type Held = ReturnType<Pi["hold"]>;
const browse = (ref: Held) => ref.browse!({ folder: "root" }, context);

async function changeClient(p: Pi, id: ThingId, json: string) {
	const registration = p.registration(id);
	await until(registration.state, (s) => s.kind === "live", within("the registration", context));
	const file = new TextEncoder().encode(json);
	const result = await registration.setClient!({ file, agentMarked: registration.agentMarked!.value }, context);
	assert.equal(result.error, "");
}

function rotateClient(p: Pi, id: ThingId) {
	p.google.clientSecrets.set("pi.apps.googleusercontent.com", "changed");
	return changeClient(p, id, CLIENT.replace("s3cret", "changed"));
}

async function denied(p: Pi, ref: Held) {
	p.google.log = [];
	const result = await browse(ref);
	assert.match(result.kind === "failed" ? result.text : "", /registra|reconnect|connect .*again/i);
	assert.deepEqual(p.google.log, [], "no retry, renewal or use of the cached token");
}

describe("the registration behind a grant", () => {
	it("leaves Drive usable without Google App Registrations, but offers no sign-in", async (t) => {
		const p = await startPi([]);
		t.after(p.close);
		const ref = p.hold(await p.account());
		await until(ref.state, (s) => s.kind === "live", within("Drive without registrations", context));
		const { available, choices } = await ref.registrations!({}, context);
		assert.deepEqual([available, choices], [false, []]);
		assert.deepEqual(ref.info!.value, { email: "", access: [], status: "new", view: "off" });
		await assert.rejects(p.connect(ref, ["drive"], { agents: await p.account(), view: "" }), /registration/i);
		assert.deepEqual(p.google.log, []);
	});

	it("doesn't mistake a picker ID for permission, a registration or a matching mark", async (t) => {
		const p = await startPi();
		t.after(p.close);
		const thing = await p.account();
		const ref = p.hold(thing);
		const { agents, view } = await p.setUpBoth();
		await assert.rejects(p.connect(ref, ["drive"], { agents: thing, view: "" }), /registration/i);
		await assert.rejects(p.connect(ref, ["drive"], { agents: view, view: "" }), /agent|mark/i);
		await assert.rejects(p.connect(ref, [], { agents: "", view: agents }), /agent|mark/i);
		assert.deepEqual(p.google.log, []);
	});

	it("refuses a different client or purpose on a bound registration", async (t) => {
		const p = await startPi();
		t.after(p.close);
		const { ref, agents } = await p.connected();
		const registration = p.registration(agents);
		await until(registration.state, (s) => s.kind === "live", within("the registration", context));
		const set = (file: string, agentMarked: boolean) =>
			registration.setClient!({ file: new TextEncoder().encode(file), agentMarked }, context);
		assert.ok((await set(webClient(p.callback), true)).error);
		assert.ok((await set(webClient(p.callback).replace("old.apps", "pi.apps"), true)).error);
		assert.ok((await set(CLIENT, false)).error);
		assert.equal(registration.clientId!.value, "pi.apps.googleusercontent.com");
		assert.equal(registration.agentMarked!.value, true);
		assert.equal((await browse(ref)).kind, "files");
	});

	it("refuses conflicting marks across two registrations even on concurrent imports", async (t) => {
		const p = await startPi();
		t.after(p.close);
		const a = p.registration(await p.makeRegistration("People"));
		const b = p.registration(await p.makeRegistration("Agents"));
		for (const ref of [a, b]) await until(ref.state, (s) => s.kind === "live", within("registration", context));
		const answers = await Promise.all(
			[a, b].map((ref, i) =>
				ref.setClient!({ file: new TextEncoder().encode(CLIENT), agentMarked: i === 1 }, context),
			),
		);
		assert.equal(answers.filter((a) => !a.error).length, 1);
		assert.match(answers.find((a) => a.error)!.error, /different Google client IDs/);
		assert.equal([a, b].filter((ref) => ref.clientId!.value).length, 1);
	});

	it("does not adopt a completed consent after Disconnect", async (t) => {
		const p = await startPi();
		t.after(p.close);
		const { ref } = await p.connected(["drive"]);
		const { attempt } = await p.authorize(ref, ["docs"]);
		await ref.disconnect!({}, context);
		await assert.rejects(ref.finishSignIn!({ attempt }, context), /changed|again/i);
		assert.deepEqual(ref.info!.value, { email: "", access: [], status: "new", view: "off" });
		assert.ok(!p.google.log.includes("revoke"));
	});

	it("renews a valid grant after restart without a signed-in person, but never borrows the view grant", async (t) => {
		const p = await startPi();
		t.after(p.close);
		const { thing } = await p.connectedBoth(["drive"]);
		const restarted = await p.server.restart(context);
		t.after(() => restarted.close(context));
		p.google.log = [];
		await restarted.host.root(async (ctx) => {
			const held = await ctx.get(AccountKind.contract, { workspace: p.pi, thing });
			assert.equal((await held.look!({ service: "drive", tool: "search_files", args: {} }, ctx)).kind, "done");
			await assert.rejects(held.browse!({ folder: "root" }, ctx), /people only|forbidden/i);
			const refused = await held.look!({ service: "docs", tool: "read_doc", args: {} }, ctx);
			assert.match(refused.kind === "failed" ? refused.text : "", /access to that service/i);
		}, context);
		assert.equal(p.google.log.filter((one) => one === "refresh_token").length, 1);
		assert.ok(!p.google.log.some((one) => one === "docs read_doc" || one.startsWith("api ")));
	});

	it("renews each account once with the new secret and still works after restart without a person", async (t) => {
		const p = await startPi();
		t.after(p.close);
		const { ref, agents, thing } = await p.connected(["drive"]);
		const sibling = p.hold(await p.account("Second"));
		await p.connect(sibling, ["drive"], { agents, view: "" });
		for (const held of [ref, sibling]) assert.equal((await browse(held)).kind, "files");
		p.google.log = [];
		await rotateClient(p, agents);
		assert.equal((await ref.registrations!({}, context)).problem, "");
		// Old access tokens would still work at Google. Each account must refresh before the next API call.
		for (const [index, held] of [ref, sibling].entries()) {
			p.google.log.length = 0;
			const calls = await Promise.all([browse(held), browse(held)]);
			assert.ok(calls.every((r) => r.kind === "files"));
			assert.equal(p.google.log[0], "refresh_token", `refresh account ${index} before use`);
			assert.equal(p.google.log.filter((one) => one === "refresh_token").length, 1);
			assert.ok(!p.google.log.includes("authorization_code"));
			assert.ok(!p.google.log.includes("revoke"));
		}
		const restarted = await p.server.restart(context);
		t.after(() => restarted.close(context));
		p.google.log = [];
		const result = await restarted.host.root(async (ctx) => {
			const held = await ctx.get(AccountKind.contract, { workspace: p.pi, thing });
			return held.look!({ service: "drive", tool: "search_files", args: {} }, ctx);
		}, context);
		assert.equal(result.kind, "done");
		assert.equal(p.google.log.filter((one) => one === "refresh_token").length, 1);
		assert.ok(!p.google.log.includes("authorization_code"));
	});

	it("changes only exact Web callbacks; refuses stale admin edits, Desktop and agent hops", async (t) => {
		const p = await startPi();
		t.after(p.close);
		const { agents, view } = await p.setUpBoth();
		const web = p.registration(agents);
		const human = p.registration(view);
		const desktop = p.registration(await p.setUp());
		for (const r of [web, human, desktop])
			await until(r.state, (s) => s.kind === "live", within("registration", context));
		const before = [p.callback];
		const edit = (redirects: string[]) => web.setRedirects!({ before, redirects }, context);
		const remote = "https://pi.example.com/x/pi.auth/callback";
		for (const uri of [
			`${remote}?code=x`,
			`${remote}#part`,
			`${remote}/`,
			remote.replace("pi.", "*."),
			remote.replace("https:", "http:"),
			remote.replace("pi.", "me@pi."),
			`https://pi.example.com${NEXT_PATH}`,
			p.callback,
		]) {
			assert.ok((await edit([p.callback, uri])).error);
		}
		assert.ok((await edit([])).error);
		assert.ok((await desktop.setRedirects!({ before: [], redirects: before }, context)).error);
		const after = [p.callback, remote];
		assert.equal((await edit(after)).error, "");
		assert.match((await edit([remote])).error, /changed/);
		assert.deepEqual(web.redirects!.value, after);
		assert.equal(
			(
				await human.setRedirects!(
					{ before: [...human.redirects!.value], redirects: [...after, `https://pi.example.com${NEXT_PATH}`] },
					context,
				)
			).error,
			"",
		);
		assert.deepEqual(p.google.log, []);
	});

	it("keeps both grants on a redirect edit but rejects an unadopted pair from the prior revision", async (t) => {
		const p = await startPi();
		t.after(p.close);
		const { ref, selection } = await p.connectedBoth(["drive"]);
		const { attempt } = await p.authorize(ref, ["docs"], selection);
		// Remove the optional view→agent hop, leaving the normal callback.
		const view = p.registration(selection.view);
		await until(view.state, (s) => s.kind === "live", within("view registration", context));
		const result = await view.setRedirects!({ before: [...view.redirects!.value], redirects: [p.callback] }, context);
		assert.equal(result.error, "");
		await assert.rejects(ref.finishSignIn!({ attempt }, context), /changed|again/i);
		assert.deepEqual(ref.info!.value.access, ["drive"]);
		assert.equal((await ref.registrations!({}, context)).problem, "");
		p.google.log = [];
		assert.equal((await ref.look!({ service: "drive", tool: "search_files", args: {} }, context)).kind, "done");
		assert.ok(!p.google.log.includes("refresh_token"), "agent registration was not changed");
		assert.equal((await browse(ref)).kind, "files");
		assert.equal((await browse(ref)).kind, "files");
		assert.equal(p.google.log.filter((one) => one === "refresh_token").length, 1);
		assert.ok(!p.google.log.includes("authorization_code"));
		assert.ok(!p.google.log.includes("revoke"));
	});

	it("rejects sign-in if the client rotates during code exchange, without losing the prior grant", async (t) => {
		const p = await startPi();
		t.after(p.close);
		const { ref, agents } = await p.connected(["drive"]);
		p.google.beforeTokenResponse = () => rotateClient(p, agents);
		await assert.rejects(p.connect(ref, ["docs"]), /changed|again/i);
		assert.deepEqual(ref.info!.value.access, ["drive"]);
		assert.equal((await browse(ref)).kind, "files");
	});

	it("keeps a replacement refresh token but discards stale access when the client changes mid-renewal", async (t) => {
		const p = await startPi();
		t.after(p.close);
		const { ref, agents } = await p.connected(["drive"]);
		p.google.rotate = true;
		p.google.accepted.clear();
		p.google.beforeTokenResponse = () => rotateClient(p, agents);
		p.google.log = [];
		const first = await browse(ref);
		assert.match(first.kind === "failed" ? first.text : "", /changed|try again/i);
		assert.equal(p.google.log.at(-1), "refresh_token", "do not send old-revision access to Drive");
		assert.equal((await browse(ref)).kind, "files");
		assert.equal(p.google.log.filter((one) => one === "refresh_token").length, 2);
		assert.ok(!p.google.log.includes("authorization_code"));
	});

	it("does not expire a saved grant based on a refusal from a superseded revision", async (t) => {
		const p = await startPi();
		t.after(p.close);
		const { ref, agents } = await p.connected(["drive"]);
		p.google.accepted.clear();
		p.google.revoked = true;
		p.google.beforeTokenResponse = async () => {
			p.google.revoked = false;
			await rotateClient(p, agents);
		};
		const result = await browse(ref);
		assert.match(result.kind === "failed" ? result.text : "", /changed|try again/i);
		assert.equal(ref.info!.value.status, "connected");
		assert.equal((await browse(ref)).kind, "files");
	});

	it("blocks a wrong secret without expiring the grant and recovers after correcting the JSON", async (t) => {
		const p = await startPi();
		t.after(p.close);
		const { ref, agents } = await p.connected(["drive"]);
		await changeClient(p, agents, CLIENT.replace("s3cret", "incorrect"));
		p.google.log = [];
		const denied = await browse(ref);
		assert.match(denied.kind === "failed" ? denied.text : "", /refused this app/i);
		assert.deepEqual(p.google.log, ["refresh_token"]);
		assert.equal(ref.info!.value.status, "connected");
		await changeClient(p, agents, CLIENT);
		assert.equal((await browse(ref)).kind, "files");
		assert.ok(!p.google.log.includes("authorization_code"));
	});

	it("checks Use at every call against the person who authorized, not the current caller", async (t) => {
		const p = await startPi();
		t.after(p.close);
		const agents = await p.setUp();
		const account = await p.account();
		const bo = await person(p.server, { name: "Bo", in: [p.pi], role: "viewer" }, context);
		const client = await p.server.client(bo, context);
		const store = await thingsStore(p.server.host, context);
		const role = (thing: ThingId, role: "none" | "admin") =>
			store.setRole(
				{
					workspace: p.pi,
					thing,
					party: { kind: "person", person: bo.person },
					role,
					source: { kind: "manual" },
					by: { kind: "person", person: p.ann.person },
				},
				context,
			);
		await role(account, "admin");
		const his = p.hold(account, client);
		const held = client.hold(Registration.contract, { workspace: p.pi, thing: agents }, context);
		await until(held.state, (s) => s.kind === "live", within("Bo can use the registration", context));
		assert.equal(held.setClient, undefined);
		assert.equal(held.setRedirects, undefined);
		const selection = { agents, view: "" };
		await p.connect(his, ["drive"], selection, client);
		const owner = p.hold(account);
		await until(owner.state, (s) => s.kind === "live", within("owner", context));
		assert.equal((await browse(owner)).kind, "files");
		assert.ok(p.google.accepted.size);
		// Without Manage on the account the original delegation cannot be used, not even by another admin.
		await role(account, "none");
		await until(his.state, (s) => s.kind === "failed", within("Bo lost Manage", context));
		await denied(p, owner);
		await role(account, "admin");
		await until(his.state, (s) => s.kind === "live", within("Bo regained Manage", context));
		assert.equal((await browse(owner)).kind, "files");
		const { attempt } = await p.authorize(his, ["docs"], selection, client);
		await role(agents, "none");
		await until(held.state, (s) => s.kind === "failed", within("Bo lost Use", context));
		assert.deepEqual((await his.registrations!({}, context)).choices, []);
		await assert.rejects(his.finishSignIn!({ attempt }, context), /registration|permission/i);
		assert.deepEqual(his.info!.value.access, ["drive"]);
		await denied(p, owner);
		await assert.rejects(p.connect(his, ["drive"], selection, client), /registration|permission/i);
	});

	it("won't use a cached credential after registration deletion", async (t) => {
		const p = await startPi();
		t.after(p.close);
		const { ref, agents } = await p.connected();
		assert.equal((await browse(ref)).kind, "files");
		const store = await thingsStore(p.server.host, context);
		await store.remove({ workspace: p.pi, thing: agents }, context);
		await denied(p, ref);
	});

	it("uses a private project's registration there without offering it on a Global account", async (t) => {
		const p = await startPi();
		t.after(p.close);
		const agents = await p.setUp();
		const thing = await p.account();
		const workspace = await p.project(p.server.home);
		const store = await thingsStore(p.server.host, context);
		await store.setPrivate({ workspace, private: true }, context);
		for (const id of [agents, thing]) await store.move({ from: p.pi, workspace, thing: id }, context);
		const global = p.hold(await p.account());
		await until(global.state, (s) => s.kind === "live", within("Global account", context));
		assert.deepEqual((await global.registrations!({}, context)).choices, []);
		await assert.rejects(p.connect(global, ["drive"], { agents, view: "" }), /registration|permission/i);
		const local = p.client.hold(AccountKind.contract, { workspace, thing }, context);
		await p.connect(local, ["drive"], { agents, view: "" });
		assert.equal((await browse(local)).kind, "files");
	});

	it("won't use an archived registration or one moved out of reach", async (t) => {
		const p = await startPi();
		t.after(p.close);
		const { ref, agents } = await p.connected();
		assert.equal((await browse(ref)).kind, "files");
		const store = await thingsStore(p.server.host, context);
		const workspace = await p.project(p.server.home);
		await store.move({ from: p.pi, workspace, thing: agents }, context);
		await store.setPrivate({ workspace, private: true }, context);
		await denied(p, ref);
		await store.setArchived({ parent: p.pi, workspace, archived: true }, context);
		await denied(p, ref);
	});

	it("keeps accounts visible but blocks cached access when the provider is disabled", async (t) => {
		// Plugins listed in testServer's options are required. Install this one as a user plugin instead.
		const p = await startPi([]);
		t.after(p.close);
		await mkdir(p.server.userRoot, { recursive: true });
		await symlink(AUTH, join(p.server.userRoot, "google-auth"), "dir");
		await p.server.apply(context);
		const { ref } = await p.connected();
		assert.equal((await browse(ref)).kind, "files");
		const { plugins } = (await p.server.host.registry(ServerRuntime, context)).value;
		const switchAuth = async (on: boolean) => {
			const result = await plugins.change(
				{ kind: "switch", request: { plugins: ["catherder.google-auth"], on } },
				context,
			);
			assert.equal(result.kind, "delivered", JSON.stringify(result));
		};
		await switchAuth(false);
		const { available, choices, problem } = await ref.registrations!({}, context);
		assert.deepEqual([available, choices], [false, []]);
		assert.ok(problem);
		assert.equal(ref.info!.value.email, "ann@example.com");
		await denied(p, ref);
		await switchAuth(true);
		assert.equal((await ref.registrations!({}, context)).available, true);
		assert.equal((await browse(ref)).kind, "files");
		assert.equal(
			p.google.log.filter((one) => one === "refresh_token").length,
			1,
			"new generation, not cached access",
		);
	});
});
