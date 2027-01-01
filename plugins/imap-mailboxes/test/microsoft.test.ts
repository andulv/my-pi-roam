import assert from "node:assert/strict";
import { it } from "node:test";
import { renew } from "../microsoft.ts";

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
		await assert.rejects(renew(client, "fixture", signal, "imapSmtp"), /did not grant/);
	scope = "IMAP.AccessAsUser.All https://outlook.office365.com/SMTP.Send";
	await renew(client, "fixture", signal, "imapSmtp");
});
