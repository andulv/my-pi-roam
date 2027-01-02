import assert from "node:assert/strict";
import { it } from "node:test";
import { authorize } from "../oauth.ts";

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
