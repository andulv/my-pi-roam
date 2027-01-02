import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { cpSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { type AddressInfo, connect, createServer, type Server } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { BACKGROUND_CONTEXT as ctx, until, Workspace } from "@earendil-works/pi-roam/v1";
import { FileVaultKind } from "@earendil-works/pi-roam/v1/secrets";
import { OneThing } from "@earendil-works/pi-roam/v1/server";
import { owner, person, testServer, thingsStore, within } from "@earendil-works/pi-roam/v1/testing";
import { executable, parse } from "../client.ts";
import { Tunnel } from "../contract.ts";

const pass = randomBytes(32).toString("base64url");
const auth = `pi-test:${pass}`;
test("requires a modern pin and a Pi-only code", () => {
	const pin = randomBytes(32).toString("base64");
	assert.deepEqual(parse(`${pin}:${auth}`), { pin, auth });
	for (const code of [
		`${pin}:phone1:${pass}`,
		`bad:${auth}`,
		`${pin}:${auth} --proxy`,
		`${pin}:${auth}\n`,
		`${pin}:pi-test:short`,
	])
		assert.equal(parse(code), undefined);
});
async function listen(server: Server) {
	server.listen(0, "127.0.0.1");
	await once(server, "listening");
	return (server.address() as AddressInfo).port;
}
async function poll(check: () => boolean | Promise<boolean>) {
	for (let n = 0; n < 120; n++) {
		if (await check()) return;
		await delay(100);
	}
	assert.fail("condition timed out");
}

const integration = process.env.CHISEL_INTEGRATION === "1" ? test : test.skip;
integration("real loopback forward, admin, restart, disconnect and removal", async (t) => {
	const bin = await executable();
	if (!bin) return t.skip("Install pinned Chisel and setpriv for integration test");
	const dir = mkdtempSync(join(tmpdir(), "chisel-test-"));
	t.after(() => rmSync(dir, { recursive: true, force: true }));
	const target = createServer((s) => s.end("fixture"));
	const dest = await listen(target);
	t.after(() => {
		target.close();
	});
	const reserved = createServer();
	const port = await listen(reserved);
	await new Promise<void>((r) => reserved.close(() => r()));
	const another = createServer();
	const local = await listen(another);
	await new Promise<void>((r) => another.close(() => r()));
	const file = join(dir, "auth.json");
	writeFileSync(file, JSON.stringify({ [auth]: [`^127\\.0\\.0\\.1:${dest}$`] }), { mode: 0o600 });
	const peer = spawn(bin, ["server", "--host", "127.0.0.1", "--port", String(port), "--authfile", file], {
		env: {},
		stdio: ["ignore", "ignore", "pipe"],
	});
	t.after(() => {
		peer.kill();
	});
	let log = "";
	peer.stderr.on("data", (b) => {
		log += b;
	});
	await poll(() => log.includes("Listening on"));
	const pin = log.match(/Fingerprint (\S+)/)?.[1];
	assert.ok(pin);
	const root = join(dir, "plugin");
	cpSync(process.cwd(), root, { recursive: true, filter: (p) => p !== join(process.cwd(), "node_modules") });
	symlinkSync(join(process.cwd(), "node_modules"), join(root, "node_modules"), "dir");
	// A staged test copy only: no traffic leaves loopback. Production has no peer or port controls.
	const rewrite = (name: string, from: string, to: string) => {
		const f = join(root, name);
		const s = readFileSync(f, "utf8");
		assert.ok(s.includes(from));
		writeFileSync(f, s.replace(from, to));
	};
	rewrite("contract.ts", "https://tunnel.catherder.eu", `http://127.0.0.1:${port}`);
	rewrite("client.ts", "`$" + "{socket}:$" + "{socket}`", `"127.0.0.1:${local}:127.0.0.1:${dest}"`);
	const probe = () =>
		new Promise<string>((resolve) => {
			const s = connect(local, "127.0.0.1");
			s.on("error", () => resolve("closed"));
			s.on("data", (b) => {
				s.destroy();
				resolve(b.toString());
			});
			s.setTimeout(500, () => {
				s.destroy();
				resolve("timeout");
			});
		});
	let app = await testServer({ plugins: [root] }, ctx);
	t.after(() => app.close(ctx));
	const store = await thingsStore(app.host, ctx);
	const workspace = store.pi;
	const principal = await owner(app, ctx);
	const make = async (name: string) => {
		const client = await app.client(principal, ctx);
		const place = client.hold(Workspace, { workspace }, ctx);
		await until(place.state, () => !!place.makeThing, within("make", ctx));
		return { workspace, thing: (await place.makeThing!({ kind: Tunnel.name, name, input: {} }, ctx)).thing };
	};
	const address = await make("Phone");
	const other = await make("Other");
	const viewer = await person(app, { name: "Viewer", in: [workspace], role: "viewer" }, ctx);
	await assert.rejects(
		app.host.root(
			async (c) => {
				await c.get(Tunnel.contract, address);
			},
			ctx,
			{ principal: viewer },
		),
		{ code: "forbidden" },
	);
	const code = `${pin}:${auth}`;
	await app.host.root(
		async (c) => {
			await until((await c.get(OneThing, { kind: FileVaultKind.name })).thing, Boolean, within("vault", c));
			const ref = await c.get(Tunnel.contract, address);
			assert.ok(ref.connect && ref.disconnect && ref.status);
			await assert.rejects(ref.connect({ code: "wrong" }, c), /Invalid Chisel/);
			await ref.connect({ code }, c);
			await until(ref.status, (s) => s === "online", within("online", c));
			const second = await c.get(Tunnel.contract, other);
			assert.ok(second.connect && second.disconnect);
			await assert.rejects(second.connect({ code }, c), /already paired/);
			await second.disconnect(c);
		},
		ctx,
		{ principal },
	);
	await poll(async () => (await probe()) === "fixture");
	app = await app.restart(ctx);
	await poll(async () => (await probe()) === "fixture");
	await app.host.root(
		async (c) => {
			const ref = await c.get(Tunnel.contract, address);
			assert.ok(ref.connect && ref.disconnect && ref.status);
			await ref.disconnect(c);
			await poll(async () => (await probe()) === "closed");
			await ref.connect({ code: `${randomBytes(32).toString("base64")}:${auth}` }, c);
			await until(ref.status, (s) => s === "denied", within("reject wrong pin", c));
			await ref.disconnect(c);
			await ref.connect({ code }, c);
			await until(ref.status, (s) => s === "online", within("reconnect", c));
		},
		ctx,
		{ principal },
	);
	await (await thingsStore(app.host, ctx)).remove(address, ctx);
	await poll(async () => (await probe()) === "closed");
});
