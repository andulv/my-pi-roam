import assert from "node:assert/strict";
import { it } from "node:test";
import { authorize, renew } from "../oauth.ts";

it("Microsoft sending needs both delegated Outlook scopes; Graph and app permissions do not count", async (t) => {
	const client = { id: "test", secret: "fixture" };
	const signal = new AbortController().signal;
	let scope: string | undefined;
	t.mock.method(globalThis, "fetch", async () =>
		Response.json({ access_token: "fixture", token_type: "Bearer", expires_in: 3600, scope }),
	);
	for (scope of [
		undefined,
		"SMTP.Send",
		"IMAP.AccessAsUser.All",
		"IMAP.AccessAsUser.All https://graph.microsoft.com/SMTP.Send",
		"IMAP.AccessAsUser.All SMTP.SendAsApp",
	])
		await assert.rejects(renew(client, "fixture", signal, "imap-smtp"), /did not grant/);
	scope = "IMAP.AccessAsUser.All https://outlook.office365.com/SMTP.Send";
	await renew(client, "fixture", signal, "imap-smtp");
});

it("verifying an app requests no account access and rejects an ambiguous callback", async () => {
	const uri = "https://pi.example.org/x/pi.auth/callback";
	let page = new URLSearchParams();
	await assert.rejects(
		authorize("test", undefined, {
			signal: new AbortController().signal,
			notify(event) {
				if (event.type === "auth_url") page = new URL(event.url).searchParams;
			},
			prompt: async () => assert.fail(),
			catchRedirect: async () => ({
				uri,
				wait: async () => `${uri}?code=first&code=second&state=${page.get("state")}`,
			}),
		}),
		/different sign-in session/,
	);
	assert.equal(page.get("scope"), "openid");
	assert.equal(page.get("code_challenge_method"), "S256");
});

it("a Graph grant cannot be substituted for another purpose", async (t) => {
	const client = { id: "test", secret: "fixture" };
	const signal = new AbortController().signal;
	t.mock.method(globalThis, "fetch", async () =>
		Response.json({
			access_token: "fixture",
			token_type: "Bearer",
			expires_in: 3600,
			scope: "https://graph.microsoft.com/Contacts.ReadWrite",
			refresh_token: "rotated",
		}),
	);
	await assert.rejects(renew(client, "fixture", signal, "outlook-calendar"), /Calendars.ReadWrite/);
	assert.equal((await renew(client, "fixture", signal, "outlook-contacts")).refresh, "rotated");
});
