// The plugin on a real server (`testServer`), with the test model provider and a quota source that knows it (a facet of
// the test's, loaded beside the base's): `ProviderQuota` reads a provider's quota through the provider's own `authorize`
// (the source sees the faux key, so the server held the provider as the server), refuses one who may not read the
// provider, answers `null` for a thing no source knows, and `refresh` asks again.

import assert from "node:assert/strict";
import { afterEach, beforeEach, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
	BACKGROUND_CONTEXT as context,
	defineFacet,
	type EpochMs,
	type PiRoamPrincipal,
	until,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { DocumentKind } from "@earendil-works/pi-roam/v1/markdown-documents";
import type { ProviderId } from "@earendil-works/pi-roam/v1/providers";
import {
	owner,
	person,
	TEST_MODEL_PROVIDER,
	type TestServer,
	testModelProvider,
	testServer,
	thingsStore,
} from "@earendil-works/pi-roam/v1/testing";
import { type QuotaSource, QuotaSources } from "../contract.server.ts";
import { isReading, ProviderQuota } from "../contract.ts";
import { pluginCopy } from "./plugin-copy.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));

/** The faux provider's key, by which the source's reading says the key came through `authorize`. */
const FAUX_KEY = "test";

/** A quota source for the test model provider: its reading says whether `authorize` gave the faux key. */
const fauxSource: QuotaSource = {
	id: "faux",
	matches: (account) => account.providerType === "faux",
	read: async ({ authorize }) => {
		const { auth } = await authorize();
		const now = Date.now();
		return {
			kind: "reading",
			windows: [
				{
					label: auth.apiKey === FAUX_KEY ? "5-hour limit" : "5-hour limit (no key came)",
					period: "five_hours",
					used: 0.25,
					resetsAt: (now + 2 * 60 * 60_000) as EpochMs,
				},
				{ label: "Weekly limit", period: "week", used: 0.5, resetsAt: (now + 60 * 60_000) as EpochMs },
			],
			credits: null,
			resets: null,
			spend: null,
			plan: { id: "pro" },
			peakPricing: null,
		};
	},
};

const fauxFacet = defineFacet((_host, self) => {
	self.contribute(QuotaSources, [fauxSource]);
});

let server: TestServer;
let copy: Awaited<ReturnType<typeof pluginCopy>>;
let pi: WorkspaceId;
beforeEach(async () => {
	copy = await pluginCopy(ROOT);
	server = await testServer(
		{ plugins: [copy.folder, TEST_MODEL_PROVIDER], facets: [{ name: "faux-quotas-source", facet: fauxFacet }] },
		context,
	);
	pi = (await thingsStore(server.host, context)).pi;
});
afterEach(async () => {
	await server.close(context);
	await copy.remove();
});

/** Holds `provider`'s quota as `principal` and waits for a reading (not `null`: a source answered). */
async function readingOf(principal: PiRoamPrincipal, provider: ProviderId) {
	const client = await server.client(principal, context);
	const ref = client.hold(ProviderQuota, { provider }, context);
	const quota = await until(ref.quota, (value) => isReading(value), context);
	assert.ok(isReading(quota), "a reading");
	return { quota, client, provider };
}

it("reads a provider's quota through its authorize, as the server, for whoever may read the provider", async () => {
	const maker = await owner(server, context);
	const provider = await testModelProvider(server, { workspace: pi, by: maker }, context);
	const { quota } = await readingOf(maker, provider);
	assert.deepEqual(
		quota.windows.map(({ label, used }) => ({ label, used })),
		[
			{ label: "5-hour limit", used: 0.25 },
			{ label: "Weekly limit", used: 0.5 },
		],
		"the source saw the faux key: the server held the provider and called its authorize",
	);
	assert.equal(quota.error, null);
	assert.deepEqual(quota.plan, { id: "pro" });
});

it("refuses one who may not read the provider", async () => {
	const maker = await owner(server, context);
	const provider = await testModelProvider(server, { workspace: pi, by: maker }, context);
	const outsider = await person(server, { name: "Outsider" }, context);
	const client = await server.client(outsider, context);
	const ref = client.hold(ProviderQuota, { provider }, context);
	const state = await until(ref.state, (value) => value.kind === "failed" || value.kind === "live", context);
	assert.equal(state.kind, "failed", "an outsider holds nothing of it");
});

it("answers null for a thing that is no model provider, and refresh answers null too", async () => {
	const maker = await owner(server, context);
	const things = await thingsStore(server.host, context);
	// A document implements no `ModelProvider`: no source can know it.
	const document = await things.make(
		{
			kind: DocumentKind.name,
			workspace: pi,
			name: "Notes",
			input: {},
			by: { kind: "person", person: maker.person },
		},
		context,
	);
	const client = await server.client(maker, context);
	// A document's id where a provider's is asked for: the point of the case, so one cast, here.
	const ref = client.hold(ProviderQuota, { provider: document as ProviderId }, context);
	const quota = await until(ref.quota, (value) => value !== undefined, context);
	assert.equal(quota, null);
	await client.root(async (ctx) => assert.equal(await ref.refresh!({}, ctx), null), context);
});

it("refresh asks the service again and answers null", async () => {
	const maker = await owner(server, context);
	const provider = await testModelProvider(server, { workspace: pi, by: maker }, context);
	const { quota, client } = await readingOf(maker, provider);
	const ref = client.hold(ProviderQuota, { provider }, context);
	assert.equal(quota.windows.length, 2);
	const answer = await client.root(async (ctx) => ref.refresh!({}, ctx), context);
	assert.equal(answer, null);
	// The reading is still there, read again now.
	const again = await until(ref.quota, (value) => isReading(value), context);
	assert.ok(isReading(again), "a reading again");
	assert.equal(again.windows.length, 2);
});
