import assert from "node:assert/strict";
import { it } from "node:test";
import { forSync } from "../oauth.ts";

const thing = "mail";
const binding = { by: { consumer: thing }, registration: "app", purpose: "imap" };
const account = { microsoft: { binding, version: "grant" }, token: "ref" };
const access = { token: "access", until: Date.now() + 60000 };
const cached = { ...access, version: "grant", generation: "a", revision: "1" };

it("checks Microsoft permissions on a cache hit and never reuses access without the provider", async () => {
	const provider = { generation: "a", check: async () => ({ ok: false, message: "denied" }) };
	const use = (current) => forSync(thing, account, { microsoft: () => current }, cached, {});
	await assert.rejects(use(provider), /denied/);
	await assert.rejects(use(undefined), /unavailable/);
});

it("keeps a rotated refresh token but rejects access across a registration change or provider reload", async () => {
	for (const change of ["revision", "generation"]) {
		let saved = "old";
		const ctx = {
			get: async () => ({
				get: async () => Buffer.from(JSON.stringify(saved)),
				replace: async ({ value }) => {
					saved = JSON.parse(value.toString());
				},
			}),
		};
		const provider = {
			generation: "a",
			revision: "1",
			check: async () => ({ ok: true, value: { binding, revision: provider.revision } }),
			renew: async () => {
				provider[change] = "new";
				return { ok: true, value: { access, refresh: "rotated" } };
			},
		};
		await assert.rejects(forSync(thing, account, { microsoft: () => provider }, undefined, ctx), /changed/);
		assert.equal(saved, "rotated");
	}
});
