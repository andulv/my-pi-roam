// Signing in to Google, and an account as people and the page use it.
import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { BACKGROUND_CONTEXT as context, sleep, until } from "@earendil-works/pi-roam/v1";
import { Things } from "@earendil-works/pi-roam/v1/server";
import { person, within } from "@earendil-works/pi-roam/v1/testing";
import { DRIVES } from "../contract.ts";
import { keptClient, readClient, readKept } from "../oauth.ts";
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
		await p.setUp();
		const ref = p.hold(await p.account());
		const { address, back } = await p.connect(ref, ["drive", "docs"]);
		assert.equal(new URL(back).pathname, "/x/pi.auth/callback");
		const scopes = address.searchParams
			.get("scope")
			?.split(" ")
			.map((one) => one.split("/").pop());
		assert.deepEqual(scopes, ["openid", "email", "drive.readonly", "drive.file", "documents"]);
		assert.equal(address.searchParams.get("access_type"), "offline");
		const info = await until(ref.info!, ({ status }) => status === "connected", within("the grant", context));
		assert.deepEqual(
			{ ...info, client: "" },
			{
				email: "ann@example.com",
				access: ["drive", "docs"],
				status: "connected",
				view: "off",
				client: "",
				ready: true,
			},
		);
		assert.doesNotMatch(JSON.stringify(info), /refresh|s3cret/);
	});

	it("takes the pasted address, and says when the account is another one", async () => {
		await p.setUp();
		const ref = p.hold(await p.account());
		await p.connect(ref, ["drive"], true);
		p.google.email = "bo@example.com";
		await assert.rejects(p.connect(ref, ["docs"]), /bo@example\.com, but this is ann@example\.com/);
		assert.equal(ref.info!.value.email, "ann@example.com");
	});

	it("signs in with a client taken over from another app, at an address registered for that one", async () => {
		await p.setUp(p.ann, webClient("https://demo.example.com/signin-google", "http://localhost:5274/signin-google"));
		const ref = p.hold(await p.account());
		const { address } = await p.connect(ref, ["drive"], true);
		assert.equal(address.searchParams.get("redirect_uri"), "http://localhost:5274/signin-google");
		assert.equal(address.searchParams.get("client_id"), "old.apps.googleusercontent.com");
		await until(ref.info!, ({ status }) => status === "connected", within("the grant", context));
	});

	it("comes back by itself once Pi's own address is registered for it", async () => {
		const own = `http://127.0.0.1:${p.server.port}/x/pi.auth/callback`;
		await p.setUp(p.ann, webClient("http://localhost:5274/signin-google", own));
		const ref = p.hold(await p.account());
		const { address } = await p.connect(ref, ["drive"]);
		assert.equal(address.searchParams.get("redirect_uri"), own);
	});

	it("reads a client as the first version kept it", () => {
		assert.deepEqual(readKept(JSON.stringify("s3cret")), { secret: "s3cret", redirects: [] });
		const client = readClient(webClient("https://a.example.com/x"));
		assert.deepEqual(readKept(keptClient(client)), { secret: "s3cret", redirects: ["https://a.example.com/x"] });
	});

	it("adds access to what was granted, and shows only what the person left ticked", async () => {
		const { ref } = await p.connected(["drive"]);
		p.google.unticked = ["https://www.googleapis.com/auth/spreadsheets"];
		const { address } = await p.connect(ref, ["docs", "sheets"]);
		assert.match(address.search, /drive\.readonly/);
		await until(ref.info!, ({ access }) => access.join() === "drive,docs", within("the access", context));
	});

	it("refuses a file that is no client, and anybody but an Admin", async () => {
		assert.match((await p.setUp(p.ann, "{}"))?.error ?? "", /isn't the JSON file/);
		const bo = await person(p.server, { name: "Bo", in: [p.pi], role: "editor" }, context);
		assert.equal(await p.setUp(bo), undefined);
	});
});

describe("the Drive view's own client", () => {
	const alter = (ref: ReturnType<Pi["hold"]>, id: string, how: Parameters<NonNullable<typeof ref.alter>>[0]["how"]) =>
		ref.alter!({ id, how }, context);

	it("is signed in along with the one for agents, in one go", async () => {
		const { pages, ref } = await p.connectedBoth(["drive", "docs"]);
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
		await ref.disconnect!({}, context);
		assert.equal(p.google.log.filter((one) => one === "revoke").length, 2);
		assert.deepEqual([ref.info!.value.status, ref.info!.value.view], ["new", "new"]);
	});

	it("is all that is signed in where agents have what they need, or get nothing", async () => {
		const { ref } = await p.connected(["drive"]);
		await p.setUp(p.ann, viewClient(`http://127.0.0.1:${p.server.port}/x/pi.auth/callback`), "view");
		await until(ref.info!, ({ view }) => view === "new", within("the view's client", context));
		const { address, pages } = await p.connect(ref, []);
		assert.equal(address.searchParams.get("client_id"), "view.apps.googleusercontent.com");
		assert.match(address.searchParams.get("scope") ?? "", /auth\/drive$/);
		assert.deepEqual(pages, []);
		await until(ref.info!, ({ view }) => view === "connected", within("the grant", context));
		assert.deepEqual(ref.info!.value.access, ["drive"]);
	});

	it("says why when the person refuses either", async () => {
		await p.setUpBoth();
		const ref = p.hold(await p.account());
		p.google.unticked = ["https://www.googleapis.com/auth/drive"];
		await assert.rejects(p.connect(ref, ["drive"]), /wasn't ticked/);
		assert.equal(ref.info!.value.view, "new");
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

	it("isn't the one for agents", async () => {
		const file = webClient("http://localhost:5274/signin-google");
		await p.setUp(p.ann, file);
		assert.match((await p.setUp(p.ann, file, "view"))?.error ?? "", /for agents alone/);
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
		const { thing: own } = await p.connected();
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

	it("asks Google for a token once for calls at the same time", async () => {
		const { ref } = await p.connected();
		const three = () =>
			Promise.all(["root", "folder0000001", "root"].map((folder) => ref.browse!({ folder }, context)));
		const renewed = () => p.google.log.filter((one) => one === "refresh_token").length;
		await three();
		assert.equal(renewed(), 1);
		p.google.accepted.clear();
		assert.deepEqual(
			(await three()).map(({ kind }) => kind),
			["files", "files", "files"],
		);
		assert.equal(renewed(), 2);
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
	});

	it("forgets everything on Disconnect and tells Google", async () => {
		const { ref } = await p.connected();
		await ref.disconnect!({}, context);
		await until(ref.info!, ({ email, status }) => status === "new" && email === "", within("the end", context));
		assert.ok(p.google.log.includes("revoke"));
		const round = await ref.browse!({ folder: "root" }, context);
		assert.match(round.kind === "failed" ? round.text : "", /isn't connected/);
	});
});
