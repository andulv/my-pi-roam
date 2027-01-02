import assert from "node:assert/strict";
import { it } from "node:test";
import { GoogleProblem, readClient } from "../oauth.ts";

it("rejects ambiguous or malformed client files without echoing credentials", () => {
	const fields = { client_id: "sample.apps.googleusercontent.com", client_secret: "private-secret" };
	for (const file of [JSON.stringify({ installed: fields, web: fields }), "private-broken"]) {
		assert.throws(
			() => readClient(file),
			(error) => {
				assert.ok(error instanceof GoogleProblem);
				assert.equal(error.code, "client");
				assert.doesNotMatch(error.message, /private-/);
				return true;
			},
		);
	}
});
