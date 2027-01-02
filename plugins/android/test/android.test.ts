import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { X509Certificate } from "node:crypto";
import { once } from "node:events";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync } from "node:fs";
import { createServer } from "node:https";
import { syncBuiltinESMExports } from "node:module";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import tls from "node:tls";
import { BACKGROUND_CONTEXT as context, until, Workspace } from "@earendil-works/pi-roam/v1";
import { FileVaultKind } from "@earendil-works/pi-roam/v1/secrets";
import { OneThing } from "@earendil-works/pi-roam/v1/server";
import { owner, person, testServer, thingsStore, within } from "@earendil-works/pi-roam/v1/testing";
import { credentials, endpoint, fingerprint, webUrl } from "../connection.ts";
import { Device } from "../contract.ts";
import { probe } from "../plainapp.ts";

const login = { clientId: "fixture-id", token: "mock-test-credential-001" };
test("only private LAN addresses become PlainApp web URLs", () => {
	assert.equal(webUrl("192.168.2.3"), "https://192.168.2.3:8443/");
	for (const host of ["chisel", "example.org", "192.168.2.3/other", '10.0.0.1"', "10.0.0.1?token=test"])
		assert.equal(webUrl(host), undefined);
});
test("only tunnel or LAN; copied examples cannot select a destination or query", () => {
	assert.equal(endpoint("chisel")?.port, 18443);
	assert.equal(endpoint("192.168.2.3")?.port, 8443);
	for (const host of [
		"10.256.3.5",
		"localhost",
		"example.org",
		"198.18.1.2",
		"127.0.0.1",
		"169.254.169.254",
		"172.32.1.1",
		"192.168.01.1",
		"chisel:1234",
		"https://chisel",
	])
		assert.equal(endpoint(host), undefined);
	const curl = `curl -X POST "https://not-a-phone/graphql" -H "c-id: fixture-id" -H "Authorization: Bearer ${login.token}" --data '{"query":"mutation { logout }"}'`;
	assert.deepEqual(credentials("", curl), login);
	assert.deepEqual(credentials(login.clientId, login.token), login);
	assert.equal(credentials("", curl + curl), undefined);
	assert.equal(credentials("a", `${login.token}\nInjected: foo`), undefined);
});
test("pinned TLS, safe responses, admin-only vault save, replacement and disconnect", async (t) => {
	const dir = mkdtempSync(join(tmpdir(), "android-test-"));
	t.after(() => rmSync(dir, { recursive: true, force: true }));
	execFileSync(
		"openssl",
		[
			"req",
			"-x509",
			"-newkey",
			"rsa:2048",
			"-nodes",
			"-keyout",
			"key",
			"-out",
			"cert",
			"-subj",
			"/CN=localhost",
			"-days",
			"1",
		],
		{ cwd: dir, stdio: "ignore" },
	);
	const cert = readFileSync(join(dir, "cert"));
	const pin = new X509Certificate(cert).fingerprint256;
	const calls: string[] = [];
	const phone = createServer({ cert, key: readFileSync(join(dir, "key")) }, async (req, res) => {
		let data = "";
		for await (const chunk of req) data += chunk;
		assert.equal(req.url, "/graphql");
		assert.equal(req.method, "POST");
		assert.equal(req.headers["c-id"], login.clientId);
		const { query } = JSON.parse(data);
		assert.match(query, /^query DeviceCheck/);
		assert.doesNotMatch(query, /mutation|logout/i);
		calls.push(query);
		if (req.headers.authorization !== `Bearer ${login.token}`) {
			res.writeHead(401);
			res.end("confidential rejection");
			return;
		}
		res.end(
			JSON.stringify({
				data: {
					app: { deviceName: "Fixture", capabilities: ["PACKAGES"], access: ["FILES"] },
					deviceInfo: {
						manufacturer: "Samsung",
						model: "A17",
						osName: "Android",
						osVersion: "16",
						appVersion: "1",
						totalStorage: 128000000000,
						totalMemory: 4096000000,
					},
					deviceStatus: {
						batteryLevel: 67,
						charging: false,
						storageAvailable: "9600000000",
						memoryAvailable: null,
						uptimeSec: 5440,
					},
				},
			}),
		);
	});
	phone.listen(0, "127.0.0.1");
	await once(phone, "listening");
	t.after(() => {
		phone.close();
	});
	let tunnelDown = false;
	const connect = tls.connect;
	t.mock.method(tls, "connect", (options: tls.ConnectionOptions) => {
		if (options.port === 18443) {
			assert.equal(options.host, "127.0.0.1");
			if (tunnelDown) throw new Error("fixture offline");
		} else {
			assert.equal(options.host, "192.168.2.3");
			assert.equal(options.port, 8443);
		}
		return connect({ ...options, host: "127.0.0.1", port: (phone.address() as AddressInfo).port });
	});
	syncBuiltinESMExports();
	t.after(() => {
		t.mock.restoreAll();
		syncBuiltinESMExports();
	});
	await assert.rejects(probe("chisel", "00".repeat(32), login), /pinWrong/);
	assert.equal(calls.length, 0);
	const status = await probe("chisel", pin, login);
	assert.equal(status.health.batteryLevel, 67);
	assert.equal(status.health.storageAvailable, "9600000000");
	// Stage the plugin with Pi itself outside the plugin root, just as in production.
	const root = join(dir, "android");
	cpSync(process.cwd(), root, { recursive: true, filter: (path) => path !== join(process.cwd(), "node_modules") });
	mkdirSync(join(root, "node_modules"));
	symlinkSync(
		join(process.cwd(), "node_modules", "@earendil-works"),
		join(root, "node_modules", "@earendil-works"),
		"dir",
	);
	cpSync(join(process.cwd(), "node_modules", "@noble"), join(root, "node_modules", "@noble"), { recursive: true });
	const app = await testServer({ plugins: [root] }, context);
	t.after(() => app.close(context));
	const store = await thingsStore(app.host, context);
	const workspace = store.pi;
	const principal = await owner(app, context);
	await app.host.root(async (ctx) => {
		await until((await ctx.get(OneThing, { kind: FileVaultKind.name })).thing, Boolean, within("vault", ctx));
	}, context);
	const viewer = await person(app, { name: "Viewer", in: [workspace], role: "viewer" }, context);
	assert.ok(!(await store.placesIn(workspace, context)).some((row) => row.kind === Device.name));
	const client = await app.client(principal, context);
	const place = client.hold(Workspace, { workspace }, context);
	await until(place.state, () => !!place.makeThing, within("make", context));
	const make = (name: string) => place.makeThing!({ kind: Device.name, name, input: {} }, context);
	const { thing } = await make("Phone");
	const other = await make("Tablet");
	const address = { thing, workspace };
	await assert.rejects(
		app.host.root(
			async (ctx) => {
				await ctx.get(Device.contract, address);
			},
			context,
			{ principal: viewer },
		),
		{ code: "forbidden" },
	);
	await app.host.root(
		async (ctx) => {
			const ref = await ctx.get(Device.contract, address);
			assert.ok(ref.save && ref.connection && ref.check && ref.disconnect && ref.switchToTunnel);
			const payload = { ...login, host: "chisel", pin };
			const ok = await ref.save({ ...payload, host: "192.168.2.3" }, ctx);
			await until(ref.connection, (c) => c?.host === "192.168.2.3", within("LAN saved", ctx));
			tunnelDown = true;
			await assert.rejects(ref.switchToTunnel({}, ctx));
			assert.equal(ref.connection.value?.host, "192.168.2.3");
			assert.equal((await ref.check({}, ctx)).name, "Fixture");
			tunnelDown = false;
			assert.equal((await ref.switchToTunnel({}, ctx)).name, "Fixture");
			assert.equal(ok.name, "Fixture");
			const tablet = await ctx.get(Device.contract, { workspace, thing: other.thing });
			assert.ok(tablet.check);
			await assert.rejects(tablet.check({}, ctx), /missing/);
			const visible = await until(ref.connection, (c) => c?.host === "chisel", within("saved", ctx));
			assert.deepEqual(visible, { host: "chisel", pin: fingerprint(pin) });
			await assert.rejects(ref.save({ ...payload, token: "incorrect-token-test-only" }, ctx), /denied/);
			assert.equal((await ref.check({}, ctx)).name, "Fixture");
			await ref.disconnect(ctx);
			await until(ref.connection, (c) => c === null, within("disconnected", ctx));
			await assert.rejects(ref.check({}, ctx), /missing/);
		},
		context,
		{ principal },
	);
});
test("SMS submission uses fixed variables, one request and a matching receipt", async () => {
	const { sendSms } = await import("../sms.ts");
	const { randomUUID } = await import("node:crypto");
	const input = { number: "+15550101010", body: 'Hi "there"', requestId: randomUUID(), subscriptionId: null };
	let calls = 0;
	const fake = {
		query: async (_schema: unknown, query: string, variables: object) => {
			calls++;
			assert.ok(!query.includes(input.number));
			assert.deepEqual(variables, input);
			return { sendSms: { requestId: input.requestId, requiresConfirmation: false } };
		},
	} as unknown as import("../plainapp.ts").Phone;
	await assert.rejects(sendSms(fake, { ...input, number: "123,456" }), /badSms/);
	assert.deepEqual(await sendSms(fake, input), { requiresConfirmation: false });
	assert.equal(calls, 1);
});
