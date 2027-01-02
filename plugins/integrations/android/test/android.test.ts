import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { X509Certificate } from "node:crypto";
import dns from "node:dns/promises";
import { once } from "node:events";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:https";
import { syncBuiltinESMExports } from "node:module";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { credentials, lan, origin, webUrl } from "../connection.ts";
import { phone, probe } from "../plainapp.ts";
import { local, transport } from "../transport.ts";

const login = { clientId: "fixture-id", token: "mock-test-credential-001" };
test("only private LAN addresses become PlainApp web URLs", () => {
	assert.equal(webUrl("192.168.2.3:9654"), "https://192.168.2.3:9654/");
	for (const host of ["chisel", "example.org", "192.168.2.3/other", '10.0.0.1"', "10.0.0.1?token=test"])
		assert.equal(webUrl(host), undefined);
});
test("LAN inputs, HTTPS origins and private DNS answers only", async (t) => {
	assert.equal(origin(lan("192.168.2.3")!), "https://192.168.2.3:8443/");
	assert.deepEqual(lan("Phone.local"), { host: "phone.local", port: 8443 });
	assert.deepEqual(lan("https://phone:8654/"), { host: "phone", port: 8654 });
	assert.equal(lan("https://phone")?.port, 443);
	for (const host of [
		"10.256.3.5",
		"localhost",
		"198.18.1.2",
		"127.0.0.1",
		"169.254.169.254",
		"172.32.1.1",
		"192.168.01.1",
		"127.1",
		"0x7f000001",
		"http://phone",
		"https://user@phone",
		"phone:65536",
		"phone:0",
		"phone?x",
		"phone#secret",
		"https://phone/graphql",
	])
		assert.equal(lan(host), undefined);
	let ip = "192.168.1.90";
	t.mock.method(dns, "lookup", async () => ({ address: ip, family: 4 }));
	syncBuiltinESMExports();
	t.after(() => {
		t.mock.restoreAll();
		syncBuiltinESMExports();
	});
	assert.deepEqual(await local("https://phone:8644/"), { host: ip, port: 8644 });
	for (ip of ["127.0.0.1", "169.254.169.254", "8.8.8.8"])
		await assert.rejects(local("https://phone:8644/"), /lanOnly/);
});
test("Chisel is optional, follows a rename and never substitutes a same-named Thing", async () => {
	let installed = false,
		enabled = false,
		port = 17532,
		online = false;
	const by = { workspace: "project", callerKey: "viewer" } as Parameters<typeof transport>[1];
	const ctx = {} as Parameters<ReturnType<typeof transport>["list"]>[0];
	let name = "desk";
	const provider = {
		list: async (access: unknown, _ctx: unknown, only?: string) => {
			assert.deepEqual(access, by);
			return !only || only === "one" ? [{ id: "one", name, online, port }] : [];
		},
	};
	const runtime = {
		plugins: { rows: () => ({ byName: () => (installed ? { plugin: "source" } : undefined) }) },
		host: { usableRegistry: () => (enabled ? { value: new Map([["source", provider]]) } : undefined) },
	};
	const routes = transport({ registry: () => ({ value: runtime }) } as unknown as Parameters<typeof transport>[0], by);
	assert.deepEqual(await routes.target("https://192.168.3.5:8443/", ctx), { host: "192.168.3.5", port: 8443 });
	assert.equal((await routes.list(ctx)).provider, "missing");
	await assert.rejects(routes.target("chisel:one", ctx), /chiselMissing/);
	installed = true;
	assert.equal((await routes.list(ctx)).provider, "unavailable");
	await assert.rejects(routes.target("chisel:one", ctx), /chiselUnavailable/);
	enabled = true;
	assert.deepEqual((await routes.list(ctx)).items, [{ id: "one", name: "desk", online: false, port }]);
	await assert.rejects(routes.target("chisel:one", ctx), /forwardOffline/);
	online = true;
	await assert.rejects(routes.target("chisel:desk", ctx), /forwardMissing/);
	assert.deepEqual(await routes.target("chisel:one", ctx), { host: "127.0.0.1", port });
	name = "renamed";
	port++;
	assert.equal((await routes.target("chisel:one", ctx)).port, port);
});
test("copied examples cannot select a destination or query", () => {
	const curl = `curl -X POST "https://not-a-phone/graphql" -H "c-id: fixture-id" -H "Authorization: Bearer ${login.token}" --data '{"query":"mutation { logout }"}'`;
	assert.deepEqual(credentials("", curl), login);
	assert.deepEqual(credentials(login.clientId, login.token), login);
	assert.equal(credentials("", curl + curl), undefined);
	assert.equal(credentials("a", `${login.token}\nInjected: foo`), undefined);
});
test("pinned TLS before credentials and safe authentication errors", async (t) => {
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
	const fixture = createServer({ cert, key: readFileSync(join(dir, "key")) }, async (req, res) => {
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
	fixture.listen(0, "127.0.0.1");
	await once(fixture, "listening");
	t.after(() => {
		fixture.close();
	});

	const target = { host: "127.0.0.1", port: (fixture.address() as AddressInfo).port };
	await assert.rejects(probe(phone(target, "00".repeat(32), login)), /pinWrong/);
	assert.equal(calls.length, 0);
	const status = await probe(phone(target, pin, login));
	assert.equal(status.health.batteryLevel, 67);
	assert.equal(status.health.storageAvailable, "9600000000");
	await assert.rejects(probe(phone(target, pin, { ...login, token: "incorrect-token-test-only" })), /denied/);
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
test("PlainApp links use the authenticated c-id for files and media", async () => {
	const { resources } = await import("../files.ts");

	const mock = phone({ host: "127.0.0.1", port: 18513 }, "11".repeat(32), login);
	const get = await resources({
		...mock,
		query: async () => ({ app: { clientId: "phone", urlToken: Buffer.alloc(32, 1).toString("base64") } }) as never,
		resource: async (id) => {
			assert.ok(id.startsWith("c.fixture-id."));
			return Buffer.alloc(0);
		},
	});
	await get("MEDIA", "42", "PREVIEW&size=SM", 100);
	await get("FILE", "/storage/emulated/0/test", "DOWNLOAD", 100);
});
test("Clipboard reads one page on request and preserves full text and sensitive flags", async () => {
	const { clipboardHistory } = await import("../plainapp.ts");
	const { clipPageSize, ClipboardPage } = await import("../contract.ts");
	const { checkValue } = await import("@earendil-works/pi-roam/v1");
	const result = {
		items: [{ id: "example", text: "  first\nsecond  ", createdAt: "2027-01-02T01:00:00.123Z", sensitive: true }],
		total: 21,
	};
	const fixture = {
		query: async (schema: unknown, query: string, variables: object) => {
			assert.equal(schema, ClipboardPage);
			assert.ok(!checkValue(ClipboardPage, result));
			assert.match(query, /clipboardItems\(query:"",offset:\$offset,limit:\$limit\)/);
			assert.match(query, /id text sensitive createdAt/);
			assert.doesNotMatch(query, /mutation|setClipboard|deleteClipboard/);
			assert.deepEqual(variables, { offset: 20, limit: clipPageSize });
			return result;
		},
	} as unknown as import("../plainapp.ts").Phone;
	assert.deepEqual(await clipboardHistory(fixture, 20), result);
});

test("Message folders page on the phone and keep archived threads separate", async () => {
	const { conversations, smsPage, texts } = await import("../sms.ts");
	const { checkValue } = await import("@earendil-works/pi-roam/v1");
	const { SmsBox } = await import("../contract.ts");
	assert.ok(checkValue(SmsBox, "INBOX trash:true"));
	const calls: { query: string; variables: object }[] = [];
	const p = {
		query: async (_schema: unknown, query: string, variables: object) => {
			calls.push({ query, variables });
			return { items: [], total: 0, sms: [] };
		},
	} as unknown as import("../plainapp.ts").Phone;
	for (const [box, filter] of [
		["INBOX", "type:INBOX"],
		["SENT", "type:SENT"],
		["DRAFT", "type:DRAFT"],
		["TRASH", "trash:true"],
	] as const) {
		await smsPage(p, box, 30);
		const call = calls.pop();
		assert.deepEqual(call?.variables, { offset: 30, filter });
		assert.match(call?.query ?? "", /sms\(query:\$filter,offset:\$offset,limit:30\)/);
		assert.match(call?.query ?? "", /smsCount\(query:\$filter\)/);
	}
	for (const archived of [false, true]) {
		await conversations(p, 0, archived);
		assert.ok(calls.pop()?.query.includes(archived ? "items:archivedSmsConversations(" : "items:smsConversations("));
		await texts(p, "42", 0, archived);
		const call = calls.pop();
		assert.match(call?.query ?? "", /limit:31/);
		assert.deepEqual(call?.variables, {
			offset: 0,
			filter: archived ? "thread_id:42 archived:1" : "thread_id:42",
		});
	}
	await assert.rejects(texts(p, "42 trash:true", 0, false), /badReply/);
	assert.equal(calls.length, 0);
	const mixed = { ...p, query: async () => ({ items: [{ type: "SENT" }], total: 1 }) as never };
	await assert.rejects(smsPage(mixed, "INBOX", 0), /badReply/);
});

test("Messages shares pending and recent first pages but not errors, older history or refreshes", async () => {
	const { messagePages } = await import("../message-pages.ts");
	let calls = 0;
	const manage = {
		texts: async () => {
			if (++calls === 1) throw new Error("test offline");
			return [];
		},
	} as unknown as Parameters<typeof messagePages>[0];
	const first = messagePages(manage, 0);
	const ctx = {} as Parameters<typeof first.texts>[1];
	const args = { id: "42", offset: 0, archived: false };
	await assert.rejects(first.texts(args, ctx), /test offline/);
	const pending = first.texts(args, ctx);
	assert.equal(first.texts(args, ctx), pending);
	await pending;
	await first.texts({ ...args }, ctx);
	assert.equal(calls, 2);
	await first.texts({ ...args, archived: true }, ctx);
	await first.texts({ ...args, id: "41" }, ctx);
	await first.texts({ ...args, offset: 30 }, ctx);
	await first.texts({ ...args, offset: 30 }, ctx);
	await messagePages(manage, 1).texts(args, ctx);
	assert.equal(calls, 7);
});

test("Conversation cards batch the last three messages without leaking one thread into another", async () => {
	const { recentTexts } = await import("../sms.ts");
	const { checkValue } = await import("@earendil-works/pi-roam/v1");
	const item = {
		id: "1",
		address: "123",
		threadId: "42",
		type: "SENT",
		sentAt: "2026-12-19T11:30:00Z",
		body: "One\nTwo",
		isMms: false,
	};
	let calls = 0;
	const fake = {
		query: async (schema: Parameters<typeof checkValue>[0], query: string, variables: object) => {
			calls++;
			assert.equal(query.match(/offset:0,limit:3/g)?.length, 2);
			assert.deepEqual(variables, { chat0: "thread_id:42 archived:1", chat1: "thread_id:81 archived:1" });
			const data = { chat0: [item], chat1: [] };
			assert.ok(!checkValue(schema, data));
			return data;
		},
	} as unknown as import("../plainapp.ts").Phone;
	assert.deepEqual(await recentTexts(fake, ["42", "81"], true), [item]);
	await assert.rejects(recentTexts(fake, ["42 trash:true"], false), /badReply/);
	assert.equal(calls, 1);
	item.threadId = "81";
	await assert.rejects(recentTexts(fake, ["42", "81"], true), /badReply/);
});
test("Correspondents use unambiguous numbers, not shared names or one member of a group", async () => {
	const { contactIndex, people } = await import("../correspondents.ts");
	const names = contactIndex([
		{ id: "1", name: "Sam", numbers: ["+1 202 555 0100", "+12025550101", "333"] },
		{ id: "2", name: "Sam", numbers: ["222", "333"] },
	]);
	const threads = [["+12025550100"], ["222"], ["+12025550101"], ["333"], ["222", "+12025550101"]].map(
		(addresses, i) => ({
			id: String(i),
			addresses,
			address: addresses[0],
			lastMessageAt: "",
			messageCount: 42,
			read: true,
		}),
	);
	const list = people(threads, names);
	assert.deepEqual(
		list.map((g) => g.threads.map((t) => t.id)),
		[["0", "2"], ["1"], ["3"], ["4"]],
	);
	assert.equal(list[0].name, "Sam");
	assert.equal(list[2].name, "333");
});
