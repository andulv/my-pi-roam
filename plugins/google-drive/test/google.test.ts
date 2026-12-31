// Signing in to Google, and an account as people and the page use it.
import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { BACKGROUND_CONTEXT as context, sleep, until } from "@earendil-works/pi-roam/v1";
import { Things } from "@earendil-works/pi-roam/v1/server";
import { person, within } from "@earendil-works/pi-roam/v1/testing";
import { DRIVES } from "../contract.ts";
import { ROOT, viewClient, webClient } from "./fake-google.ts";
import { type Pi, startPi } from "./pi.ts";

let p: Pi;
beforeEach(async () => {
	p = await startPi();
});
afterEach(() => p.close());
const titles = (round: { kind: string; files?: { title: string }[] }) => round.files?.map(({ title }) => title);

describe("signing in", () => {
	it("comes back by itself, asks for no more than was ticked, and keeps no secret where people read", async () => {
		const agents = await p.setUp();
		const ref = p.hold(await p.account());
		const { address } = await p.connect(ref, ["drive", "docs"]);
		assert.equal(address.searchParams.get("redirect_uri"), p.callback);
		const scopes = address.searchParams
			.get("scope")
			?.split(" ")
			.map((one) => one.split("/").pop());
		assert.deepEqual(scopes, ["openid", "email", "drive.readonly", "drive.file", "documents"]);
		assert.equal(address.searchParams.get("access_type"), "offline");
		const info = await until(ref.info!, ({ status }) => status === "connected", within("the grant", context));
		assert.deepEqual(info, { email: "ann@example.com", access: ["drive", "docs"], status: "connected", view: "off" });
		assert.deepEqual(await ref.registrations!({}, context), {
			available: true,
			problem: "",
			agents,
			view: "",
			choices: [
				{
					id: agents,
					name: "Drive agents",
					clientId: "pi.apps.googleusercontent.com",
					agentMarked: true,
					web: false,
				},
			],
		});
		assert.ok(address.searchParams.get("nonce"));
		assert.equal(address.searchParams.get("code_challenge_method"), "S256");
	});

	it("refuses a different Google subject even at the same email address", async () => {
		const { ref } = await p.connected(["drive"]);
		p.google.sub = "200000000000000000002";
		await assert.rejects(p.connect(ref, ["docs"]), /account|ann@example\.com/i);
		assert.deepEqual(ref.info!.value.access, ["drive"]);
	});

	it("never asks the person to paste a redirect for an unrelated web app", async () => {
		await p.setUp(webClient("https://demo.example.com/signin-google", "http://localhost:5274/signin-google"));
		const ref = p.hold(await p.account());
		await assert.rejects(p.connect(ref, ["drive"]), /redirect|callback|address/i);
		assert.deepEqual(p.google.log, []);
	});

	it("comes back by itself once Pi's own address is registered for it", async () => {
		await p.setUp(webClient("http://localhost:5274/signin-google", p.callback));
		const ref = p.hold(await p.account());
		const { address } = await p.connect(ref, ["drive"]);
		assert.equal(address.searchParams.get("redirect_uri"), p.callback);
	});

	it("adds access to what was granted, and shows only what the person left ticked", async () => {
		const { ref } = await p.connected(["drive"]);
		p.google.unticked = ["https://www.googleapis.com/auth/spreadsheets"];
		const { address } = await p.connect(ref, ["docs", "sheets"]);
		assert.match(address.search, /drive\.readonly/);
		await until(ref.info!, ({ access }) => access.join() === "drive,docs", within("the access", context));
	});

	it("offers only configured registrations, with no implicit default", async () => {
		const ref = p.hold(await p.account());
		await p.makeRegistration("Not ready");
		const { agents, view } = await p.setUpBoth();
		await until(ref.state, (s) => s.kind === "live", within("Drive account", context));
		const picker = await ref.registrations!({}, context);
		assert.deepEqual([picker.available, picker.agents, picker.view, picker.problem], [true, "", "", ""]);
		assert.deepEqual(
			[...picker.choices].sort((a, b) => a.name.localeCompare(b.name)),
			[
				{
					id: agents,
					name: "Drive agents",
					agentMarked: true,
					web: true,
					clientId: "old.apps.googleusercontent.com",
				},
				{
					id: view,
					name: "Drive view",
					agentMarked: false,
					web: true,
					clientId: "view.apps.googleusercontent.com",
				},
			],
		);
		assert.equal(ref.info!.value.view, "off");
	});
});

describe("the Drive view's own client", () => {
	const alter = (ref: ReturnType<Pi["hold"]>, id: string, how: Parameters<NonNullable<typeof ref.alter>>[0]["how"]) =>
		ref.alter!({ id, how }, context);

	it("is signed in along with the one for agents, in one go", async () => {
		const { pages, ref, selection } = await p.connectedBoth(["drive", "docs"]);
		// Google's page for the view is opened, and leads on to the one for agents, for the same account.
		assert.deepEqual(
			pages.map((page) => [page.searchParams.get("client_id"), page.searchParams.get("login_hint")]),
			[["old.apps.googleusercontent.com", "ann@example.com"]],
		);
		const { access, email, status, view } = ref.info!.value;
		assert.deepEqual(
			[access.join(), email, status, view],
			["drive,docs", "ann@example.com", "connected", "connected"],
		);
		const bound = await ref.registrations!({}, context);
		assert.equal(bound.agents, selection.agents);
		assert.equal(bound.view, selection.view);
	});

	it("uses separate Pi callbacks when there is no Web redirect between rounds", async () => {
		const agents = await p.setUp();
		const view = await p.setUp(viewClient(p.callback), false);
		const ref = p.hold(await p.account());
		const { notices, pages } = await p.connect(ref, ["drive"], { agents, view });
		assert.deepEqual(
			notices.map((url) => url.searchParams.get("redirect_uri")),
			[p.callback, p.callback],
		);
		assert.equal(notices[1]!.searchParams.get("login_hint"), "ann@example.com");
		assert.deepEqual(pages, []);
		assert.deepEqual([ref.info!.value.status, ref.info!.value.view], ["connected", "connected"]);
	});

	it("rejects two rounds for different subjects and adopts neither grant", async () => {
		const selection = await p.setUpBoth();
		const ref = p.hold(await p.account());
		p.google.agentSub = "200000000000000000002";
		await assert.rejects(p.connect(ref, ["drive"], selection), /account|ann@example\.com/i);
		assert.deepEqual(ref.info!.value, { email: "", access: [], status: "new", view: "off" });
	});

	it("adds just the view when agents already have what they need", async () => {
		const { ref } = await p.connected(["drive"]);
		const view = await p.setUp(viewClient(p.callback), false);
		assert.equal(ref.info!.value.view, "off");
		const { address, pages } = await p.connect(ref, [], { agents: "", view });
		assert.equal(address.searchParams.get("client_id"), "view.apps.googleusercontent.com");
		assert.match(address.searchParams.get("scope") ?? "", /auth\/drive$/);
		assert.deepEqual(pages, []);
		await until(ref.info!, ({ view }) => view === "connected", within("the grant", context));
		assert.deepEqual(ref.info!.value.access, ["drive"]);
	});

	it("opens a view-only account without enabling agents", async () => {
		const view = await p.setUp(viewClient(p.callback), false);
		const ref = p.hold(await p.account());
		await p.connect(ref, [], { agents: "", view });
		await until(ref.info!, ({ view }) => view === "connected", within("the view", context));
		assert.deepEqual(ref.info!.value.access, []);
		assert.equal((await ref.browse!({ folder: "root" }, context)).kind, "files");
		assert.deepEqual(ref.tools!.value, []);
	});

	it("says why when the person refuses Drive access", async () => {
		const selection = await p.setUpBoth();
		const ref = p.hold(await p.account());
		p.google.unticked = ["https://www.googleapis.com/auth/drive"];
		await assert.rejects(p.connect(ref, ["drive"], selection), /tick|permission|access|grant/i);
		assert.equal(ref.info!.value.view, "off");
	});

	it("does what a person does over the Drive API alone, and never for agents", async () => {
		const { ref } = await p.connectedBoth(["drive"]);
		p.google.log = [];
		const root = await ref.browse!({ folder: "root" }, context);
		assert.deepEqual(titles(root), ["Contracts", "budget 9", "Budget 10", "Plan (shortcut)"]);
		const [, , , plan] = root.kind === "files" ? root.files : [];
		assert.deepEqual([plan?.id, plan?.shortcut], ["doc0000000001", "short00000001"]);
		assert.deepEqual(titles(await ref.browse!({ folder: DRIVES }, context)), ["Team"]);
		const found = await ref.find!({ id: "pdf0000000001" }, context);
		assert.deepEqual(found.kind === "file" && [found.file.owner, found.file.size], ["bo@example.com", 229_000]);
		const made = await ref.create!({ type: "form", title: "Poll", folder: "folder0000001" }, context);
		assert.equal(made.kind === "file" && made.file.parentId, "folder0000001");
		const lease = "pdf0000000001";
		const inside = async (folder: string) => titles(await ref.browse!({ folder }, context));
		assert.deepEqual(await alter(ref, lease, { kind: "rename", title: "Lease 2027.pdf" }), { kind: "done" });
		assert.deepEqual(await alter(ref, lease, { kind: "move", folder: ROOT }), { kind: "done" });
		assert.deepEqual(await inside("folder0000001"), ["Poll"]);
		assert.ok((await inside("root"))?.includes("Lease 2027.pdf"));
		assert.deepEqual(await alter(ref, lease, { kind: "trash" }), { kind: "done" });
		assert.ok(!(await inside("root"))?.includes("Lease 2027.pdf"));
		assert.deepEqual(await alter(ref, lease, { kind: "restore" }), { kind: "done" });
		assert.ok((await inside("root"))?.includes("Lease 2027.pdf"));
		const copy = await ref.copy!({ id: lease }, context);
		assert.equal(copy.kind === "file" && copy.file.title, "Copy of Lease 2027.pdf");
		assert.deepEqual(await alter(ref, "nothing", { kind: "trash" }), {
			kind: "failed",
			text: "File not found: nothing.",
		});
		assert.deepEqual(
			p.google.log.filter((one) => !/^api |^refresh_token$/.test(one)),
			[],
		);
		// Agents go on as before.
		const args = { query: "parentId = 'root'" };
		const round = await ref.look!({ service: "drive", tool: "search_files", args }, context);
		assert.equal(round.kind, "done");
		assert.ok(p.google.log.includes("drive search_files"));
	});

	it("renews its token when Google refuses it, apart from the one for agents", async () => {
		const { ref } = await p.connectedBoth(["drive"]);
		await ref.browse!({ folder: "root" }, context);
		p.google.accepted.clear();
		assert.equal((await ref.browse!({ folder: "root" }, context)).kind, "files");
		p.google.accepted.clear();
		p.google.revoked = true;
		const gone = await ref.browse!({ folder: "root" }, context);
		assert.match(gone.kind === "failed" ? gone.text : "", /Connect the account again/);
		await until(ref.info!, ({ view }) => view === "expired", within("the end", context));
		assert.equal(ref.info!.value.status, "connected");
	});
});

describe("an account", () => {
	it("lists folders first, then by name with numbers, over all pages, shortcuts as what they lead to", async () => {
		const { ref } = await p.connected();
		const root = await ref.browse!({ folder: "root" }, context);
		assert.deepEqual(titles(root), ["Contracts", "budget 9", "Budget 10", "Plan (shortcut)"]);
		assert.equal(root.kind === "files" && root.files[3]?.id, "doc0000000001");
		assert.deepEqual(titles(await ref.browse!({ folder: "folder0000001" }, context)), ["Lease.pdf"]);
		assert.deepEqual(titles(await ref.browse!({ folder: DRIVES }, context)), ["Team"]);
	});

	it("is named after its address once connected, unless it has a name of its own, and no longer once disconnected", async () => {
		await p.setUp();
		const thing = await p.account("Google account");
		const ref = p.hold(thing);
		const named = (id: typeof thing, name: string) =>
			p.asServer(async (ctx) => {
				const things = await ctx.get(Things, {});
				for (let tries = 0; tries < 100; tries++) {
					if ((await things.nameOf({ thing: id }, ctx)) === name) return;
					await sleep(50, ctx);
				}
				assert.equal(await things.nameOf({ thing: id }, ctx), name);
			});
		await p.connect(ref, ["drive"]);
		await named(thing, "ann@example.com");
		await ref.disconnect!({}, context);
		await named(thing, "Google account");
		await p.connect(ref, ["drive"]);
		await named(thing, "ann@example.com");
		const own = await p.account();
		await p.connect(p.hold(own), ["drive"]);
		await sleep(300, context);
		await named(own, "Google");
	});

	it("creates a file in a folder", async () => {
		const { ref } = await p.connected();
		const made = await ref.create!({ type: "document", title: "Notes", folder: "folder0000001" }, context);
		assert.equal(made.kind === "file" && made.file.mimeType, "application/vnd.google-apps.document");
		assert.deepEqual(titles(await ref.browse!({ folder: "folder0000001" }, context)), ["Lease.pdf", "Notes"]);
	});

	it("renames, moves, copies and trashes, a shortcut itself and never what it leads to", async () => {
		const { ref } = await p.connected();
		const list = async (folder: string) => {
			const round = await ref.browse!({ folder }, context);
			return round.kind === "files" ? round.files : [];
		};
		const plan = (await list("root")).find(({ title }) => title === "Plan (shortcut)")!;
		assert.deepEqual([plan.id, plan.shortcut], ["doc0000000001", "short00000001"]);
		const lease = "pdf0000000001";
		const alter = async (id: string, how: Parameters<NonNullable<typeof ref.alter>>[0]["how"]) =>
			assert.deepEqual(await ref.alter!({ id, how }, context), { kind: "done" });
		await alter(lease, { kind: "rename", title: "Lease 2027.pdf" });
		await alter(lease, { kind: "move", folder: ROOT });
		assert.ok((await list("root")).some(({ title }) => title === "Lease 2027.pdf"));
		assert.deepEqual(await list("folder0000001"), []);
		const copy = await ref.copy!({ id: lease }, context);
		assert.equal(copy.kind === "file" && copy.file.title, "Copy of Lease 2027.pdf");
		await alter(plan.shortcut, { kind: "trash" });
		assert.ok(!p.google.files.some(({ id }) => id === "short00000001"));
		const gone = await ref.alter!({ id: "nothing", how: { kind: "trash" } }, context);
		assert.deepEqual(gone, { kind: "failed", text: "File not found." });
		const [team] = await list(DRIVES);
		assert.equal(team?.parentId, DRIVES);
	});

	it("renews its token once when Google refuses it, and says when the grant is gone", async () => {
		const { ref } = await p.connected();
		await ref.browse!({ folder: "root" }, context);
		p.google.accepted.clear();
		assert.equal((await ref.browse!({ folder: "root" }, context)).kind, "files");
		p.google.accepted.clear();
		p.google.revoked = true;
		const gone = await ref.browse!({ folder: "root" }, context);
		assert.match(gone.kind === "failed" ? gone.text : "", /Connect the account again/);
		await until(ref.info!, ({ status }) => status === "expired", within("the end", context));
	});

	it("keeps rotated tokens under this account without losing the other grant", async () => {
		const { ref } = await p.connectedBoth(["drive"]);
		p.google.rotate = true;
		for (let i = 0; i < 2; i++) {
			p.google.accepted.clear();
			assert.equal((await ref.browse!({ folder: "root" }, context)).kind, "files");
			assert.equal((await ref.look!({ service: "drive", tool: "search_files", args: {} }, context)).kind, "done");
		}
		assert.equal(p.google.log.filter((one) => one === "refresh_token").length, 4);
	});

	it("asks Google for a token once for calls at the same time", async () => {
		const { ref } = await p.connected();
		const three = () =>
			Promise.all(["root", "folder0000001", "root"].map((folder) => ref.browse!({ folder }, context)));
		const renewed = () => p.google.log.filter((one) => one === "refresh_token").length;
		await three();
		assert.equal(renewed(), 0, "use the initial access token");
		p.google.accepted.clear();
		assert.deepEqual(
			(await three()).map(({ kind }) => kind),
			["files", "files", "files"],
		);
		assert.equal(renewed(), 1);
	});

	it("runs no change as a look, and gives a reader none", async () => {
		const { ref, thing } = await p.connected();
		const args = { fileId: "pdf0000000001", emailAddress: "x@example.com", role: "reader" };
		const round = await ref.look!({ service: "drive", tool: "share_file", args }, context);
		assert.match(round.kind === "failed" ? round.text : "", /right to change/);
		const bo = await person(p.server, { name: "Bo", in: [p.pi], role: "viewer" }, context);
		const his = p.hold(thing, await p.server.client(bo, context));
		await until(his.state, ({ kind }) => kind === "live", within("Bo's hold", context));
		assert.ok(his.browse);
		assert.equal(his.change, undefined);
		assert.equal(his.alter, undefined);
		assert.equal(his.copy, undefined);
		assert.equal(his.uploadTo, undefined);
		assert.equal(his.startSignIn, undefined);
		assert.equal(his.registrations, undefined);
		assert.equal(his.finishSignIn, undefined);
		assert.equal(his.disconnect, undefined);
	});

	it("disconnects both grants locally, leaving a sibling and both registrations usable", async () => {
		const { ref, selection } = await p.connectedBoth();
		const sibling = p.hold(await p.account("Other"));
		await p.connect(sibling, ["drive"], selection);
		await ref.disconnect!({}, context);
		await until(ref.info!, ({ email, status }) => status === "new" && email === "", within("the end", context));
		assert.equal(ref.info!.value.view, "off");
		const { agents, view, choices } = await ref.registrations!({}, context);
		assert.deepEqual([agents, view, choices.length], ["", "", 2]);
		const round = await ref.browse!({ folder: "root" }, context);
		assert.match(round.kind === "failed" ? round.text : "", /isn't connected|connect/i);
		// Force both renewals: the other account still owns two working grants.
		p.google.accepted.clear();
		assert.equal((await sibling.browse!({ folder: "root" }, context)).kind, "files");
		assert.equal((await sibling.look!({ service: "drive", tool: "search_files", args: {} }, context)).kind, "done");
		assert.equal(p.google.log.filter((one) => one === "refresh_token").length, 2);
		await p.connect(ref, ["drive"], selection);
		assert.ok(!p.google.log.includes("revoke"));
	});
});
