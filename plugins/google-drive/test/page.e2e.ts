// Optional smoke test: only the real host can exercise Pi's grants and nested PaneLayout in Chromium.
import assert from "node:assert/strict";
import { generateKeyPairSync, sign } from "node:crypto";
import { it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as ctx, until } from "@earendil-works/pi-roam/v1";
import { CredentialSignIn } from "@earendil-works/pi-roam/v1/auth";
import { DESKTOP, openPage, owner, thingsStore, within } from "@earendil-works/pi-roam/v1/testing";
import { Registration } from "catherder-google-auth/contract";
import { AccountKind, DriveView } from "../contract.ts";
import { mimeOf } from "../services.ts";

it("opens native tabs, keeps the browser beside editors and drops access on disconnect", async (t) => {
	const plugins = ["../", "../../google-auth/"].map((path) => fileURLToPath(new URL(path, import.meta.url)));
	const page = await openPage(
		{ plugins, as: owner, viewport: DESKTOP, allowWarnings: "Google frames are deliberately blocked" },
		ctx,
	);
	t.after(() => page.close(ctx));
	const { browser: b, server, as } = page;
	await b.call("Network.enable", {});
	await b.call("Network.setBlockedURLs", { urls: ["*://*.google.com/*", "*://*.googleapis.com/*"] });
	const store = await thingsStore(server.host, ctx);
	const workspace = store.pi;
	const by = { kind: "person", person: as.person } as const;
	const client = await server.client(as, ctx);
	const view = await store.make({ workspace, by, kind: Registration.name, name: "Drive view", input: {} }, ctx);
	const thing = await store.make({ workspace, by, kind: AccountKind.name, name: "Drive", input: {} }, ctx);
	const app = client.hold(Registration.contract, { workspace, thing: view }, ctx);
	const account = client.hold(AccountKind.contract, { workspace, thing }, ctx);
	await until(app.state, () => !!app.setClient, within("registration", ctx));
	const installed = { client_id: "view.apps.googleusercontent.com", client_secret: "test" };
	const file = new TextEncoder().encode(JSON.stringify({ installed }));
	assert.equal((await app.setClient!({ file, agentMarked: false }, ctx)).error, "");
	await until(account.state, () => !!account.startSignIn, within("account", ctx));
	const attempt = await account.startSignIn!({ method: "oauth", access: [], agents: "", view }, ctx);
	const pending = client.hold(CredentialSignIn, {}, ctx);
	const state = await until(
		pending.attempt,
		(s) => s?.attempt === attempt && s.status === "working" && s.notices.length > 0,
		within("consent", ctx),
	);
	const notice = state?.status === "working" && state.notices[0];
	assert.ok(notice && notice.type === "auth_url");
	const params = new URL(notice.url).searchParams;
	// Local issuer: exercise the actual account binding without real Google credentials.
	const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
	const header = { alg: "RS256", kid: "local" };
	const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
	const iat = Math.floor(Date.now() / 1000);
	const payload =
		encode(header) +
		"." +
		encode({
			iss: "https://accounts.google.com",
			aud: installed.client_id,
			sub: "100000000000000000001",
			nonce: params.get("nonce"),
			email: "ann@example.com",
			email_verified: true,
			iat,
			exp: iat + 3600,
		});
	const id_token = `${payload}.${sign("RSA-SHA256", Buffer.from(payload), privateKey).toString("base64url")}`;
	const files = ["Plan", "Notes"].map((name, i) => ({
		id: `document0000${i}`,
		name,
		mimeType: mimeOf("document"),
		parents: ["root"],
	}));
	const local = globalThis.fetch;
	let calls = 0;
	t.mock.method(globalThis, "fetch", async (input: Request | string | URL, init?: RequestInit) => {
		const url = new URL(input instanceof Request ? input.url : input);
		if (url.origin === page.origin) return local(input, init);
		switch (url.origin + url.pathname) {
			case "https://www.googleapis.com/oauth2/v3/certs":
				return Response.json({ keys: [{ ...publicKey.export({ format: "jwk" }), ...header, use: "sig" }] });
			case "https://oauth2.googleapis.com/token":
				return Response.json({
					id_token,
					access_token: "test",
					refresh_token: "refresh",
					expires_in: 3600,
					token_type: "Bearer",
					scope: params.get("scope"),
				});
			case "https://www.googleapis.com/drive/v3/files":
				calls++;
				return Response.json({ files });
			default:
				throw new Error(`Unexpected request: ${url.origin}${url.pathname}`);
		}
	});
	const back = new URL(params.get("redirect_uri")!);
	back.searchParams.set("code", "local");
	back.searchParams.set("state", params.get("state")!);
	await fetch(back);
	await until(pending.attempt, (s) => s?.status === "done", within("Google callback", ctx));
	await account.finishSignIn!({ attempt }, ctx);
	await page.open(`/w/${workspace}/t/${thing}?view=${DriveView}`);
	const row = 'tbody a[title="Plan"]';
	await b.wait(`!!document.querySelector('${row}')`);
	const link = await b.box(row);
	for (const clickCount of [1, 2])
		for (const type of ["mousePressed", "mouseReleased"])
			await b.call("Input.dispatchMouseEvent", {
				type,
				x: link.x + 34,
				y: link.y + link.height / 2,
				button: "left",
				clickCount,
			});
	const tab = '[data-pane-tab="file:document00000"] [role=tab]';
	await b.wait(`document.querySelector('iframe[title="Plan"]')?.offsetHeight>0`);
	const body = await b.box("[data-pane-body]");
	await b.drag(tab, body.x + body.width - 12, body.y + body.height / 2);
	await b.wait(`document.querySelectorAll('[data-pane-group]').length===2`);
	for (const name of ["Notes", "Plan"]) {
		await b.evaluate(
			`document.querySelector('tbody a[title="${name}"]').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',ctrlKey:true,bubbles:true,cancelable:true}))`,
		);
		await b.wait(
			`document.querySelector('iframe[title="${name}"]')?.offsetHeight>0 && document.querySelector('table').offsetHeight>0`,
		);
	}
	assert.equal(await b.evaluate('document.querySelectorAll("iframe").length'), 2);
	// Removing the registration must stop even a cached credential before the next HTTP request.
	await store.remove({ workspace, thing: view }, ctx);
	const before = calls;
	assert.equal((await account.browse!({ folder: "root" }, ctx)).kind, "failed");
	assert.equal(calls, before);
	await account.disconnect!({}, ctx);
	await b.wait(`!document.querySelector('iframe, [data-pane-tab="drive"]')`);
});
