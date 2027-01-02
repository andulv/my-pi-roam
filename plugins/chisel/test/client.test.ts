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
import { BACKGROUND_CONTEXT as ctx, until } from "@earendil-works/pi-roam/v1";
import { FileVaultKind } from "@earendil-works/pi-roam/v1/secrets";
import { OneThing } from "@earendil-works/pi-roam/v1/server";
import { owner, person, testServer, thingsStore, within } from "@earendil-works/pi-roam/v1/testing";
import { executable, parse } from "../client.ts";
import { Forwards } from "../contract.server.ts";
import { Settings, validForwards, validServer } from "../contract.ts";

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
test("HTTPS origins, distinct names and loopback bindings only", () => {
	assert.ok(validServer("https://tunnel.test:443/"));
	for (const server of [
		"http://example.org",
		"https://test@host",
		"https://test.org/other",
		"https://host?x",
		"--proxy",
		"https://host:65536",
	])
		assert.ok(!validServer(server));
	const a = { name: "chisel0", local: 19000, remote: 8000 };
	const b = { name: "second", local: 19001, remote: 8001 };
	assert.ok(validForwards([a, b]));
	for (const bad of [{ name: a.name }, { name: "bad:name" }, { local: a.local }, { local: 80 }, { remote: 65536 }])
		assert.ok(!validForwards([a, { ...b, ...bad }]));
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
integration("Global settings, two named loopback forwards, restart, edit, disconnect and wrong pin", async (t) => {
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
	const extra = createServer();
	const second = await listen(extra);
	await new Promise<void>((r) => another.close(() => r()));
	await new Promise<void>((r) => extra.close(() => r()));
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
	// Use a plaintext loopback fixture in the staged test copy only.
	const source = join(root, "client.ts");
	writeFileSync(
		source,
		readFileSync(source, "utf8").replace("\n\t\t\tserver,", '\n\t\t\tserver.replace("https:", "http:"),'),
	);
	const probe = (at = local) =>
		new Promise<string>((resolve) => {
			const s = connect(at, "127.0.0.1");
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
	const thing = await app.host.root(
		async (c) => until((await c.get(OneThing, { kind: Settings.name })).thing, Boolean, within("seed", c)),
		ctx,
		{ principal },
	);
	const address = { workspace, thing };
	const config = {
		server: `https://127.0.0.1:${port}`,
		forwards: [
			{ name: "chisel0", local, remote: dest },
			{ name: "other", local: second, remote: dest },
		],
	};
	const viewer = await person(app, { name: "Viewer", in: [workspace], role: "viewer" }, ctx);
	await assert.rejects(
		app.host.root(
			async (c) => {
				await c.get(Settings.contract, address);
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
			const ref = await c.get(Settings.contract, address);
			assert.ok(ref.save && ref.disconnect && ref.status);
			await assert.rejects(ref.save({ config, code: "wrong" }, c), /Invalid Chisel/);
			await ref.save({ config, code }, c);
			await until(ref.status, (s) => s === "online", within("online", c));
			await assert.rejects(
				ref.save({ config: { ...config, server: "https://another.test" }, code: "" }, c),
				/Invalid Chisel/,
			);
		},
		ctx,
		{ principal },
	);
	await poll(async () => (await probe()) === "fixture" && (await probe(second)) === "fixture");
	app = await app.restart(ctx);
	await poll(async () => (await probe()) === "fixture");
	const provider = (await app.host.registry(Forwards, ctx)).value.values().next().value;
	assert.ok(provider);
	assert.deepEqual(provider.list(), [
		{ name: "chisel0", online: true },
		{ name: "other", online: true },
	]);
	assert.deepEqual(provider.resolve("other"), { port: second, online: true });
	await app.host.root(
		async (c) => {
			const ref = await c.get(Settings.contract, address);
			assert.ok(ref.save && ref.disconnect && ref.status);
			await ref.save({ config: { ...config, forwards: [config.forwards[1]] }, code: "" }, c);
			await poll(async () => (await probe()) === "closed" && (await probe(second)) === "fixture");
			assert.equal(provider.resolve("chisel0"), undefined);
			await ref.disconnect(c);
			await poll(async () => (await probe(second)) === "closed");
			assert.deepEqual(provider.list(), []);
			await ref.save({ config, code: `${randomBytes(32).toString("base64")}:${auth}` }, c);
			await until(ref.status, (s) => s === "denied", within("reject wrong pin", c));
			assert.equal(provider.resolve("chisel0")?.online, false);
			await ref.disconnect(c);
		},
		ctx,
		{ principal },
	);
});
