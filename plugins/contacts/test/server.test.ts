import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { kindServer } from "@earendil-works/pi-roam/v1/testing";
import { Book, type Query } from "../contract.ts";
import { blank } from "../model.ts";
import { contactsPlugin } from "../plugin.ts";
import { serverAt } from "../server.ts";

const all: Query = { filter: "all", sort: "given", group: "", query: "", offset: 0 };
it("separates books, supports local CRUD without registration plugins and enforces ticks", async (t) => {
	const path = await mkdtemp(join(tmpdir(), "test-book-"));
	t.after(() => rm(path, { recursive: true, force: true }));
	const server = serverAt(path);
	const k = await kindServer(
		{ name: contactsPlugin.name, root: fileURLToPath(new URL("../", import.meta.url)), server },
		Book,
		context,
	);
	try {
		const ann = await k.person("Ann");
		const person = { kind: "person" as const, person: ann.person };
		const id = await k.thingIn(k.pi),
			second = await k.thingIn(k.pi);
		await k.role(k.pi, id, person, "admin");
		await k.holding(ann, k.pi, id, async (ref, ctx) => {
			const { source, total } = await ref.list!(all, ctx);
			assert.equal(total, 0);
			assert.ok((await ref.convertLocal!({ source }, ctx)).error);
			await assert.rejects(ref.startSignIn!({ provider: "google", registration: "", email: "" }, ctx));
			for (const provider of ["google", "outlook"] as const) {
				const { choices, error } = await ref.registrations!({ provider }, ctx);
				assert.deepEqual(choices, []);
				assert.match(error, provider === "google" ? /Google/ : /Microsoft/);
			}
			const card = blank();
			card.fields.given = "Anna";
			const saved = await ref.save!({ source, card }, ctx);
			assert.equal(saved.error, "");
			assert.ok(saved.id);
			const page = await ref.list!(all, ctx);
			assert.equal(page.cards[0]?.id, saved.id);
			assert.ok(ref.revision!.value > 0);
			await k.holding(ann, k.pi, second, async (other, c) => {
				const p = await other.list!(all, c);
				assert.equal(p.total, 0);
				assert.notEqual(p.source, source);
				assert.ok((await other.save!({ source, card }, c)).error);
			});
		});
		await k.role(k.pi, id, person, "viewer");
		await k.holding(ann, k.pi, id, async (ref, ctx) => {
			assert.equal(ref.save, undefined);
			assert.equal(ref.convertLocal, undefined);
			assert.equal(ref.registrations, undefined);
			assert.equal((await ref.list!(all, ctx)).total, 1);
		});
		await k.role(k.pi, id, person, "editor");
		await k.holding(ann, k.pi, id, async (ref, ctx) => {
			assert.equal(ref.refresh, undefined);
			assert.equal(ref.convertLocal, undefined);
			assert.equal(ref.updatePassword, undefined);
			assert.equal(ref.startSignIn, undefined);
			const { cards, source } = await ref.list!(all, ctx);
			const prev = cards[0];
			assert.ok(prev);
			const card = { ...prev, groups: ["Neighbors"], favorite: true };
			assert.equal((await ref.save!({ source, card }, ctx)).error, "");
			assert.match((await ref.save!({ source, card: prev }, ctx)).error, /changed/);
			assert.match((await ref.remove!({ source, id: prev.id, revision: prev.revision }, ctx)).error, /changed/);
			const updated = (await ref.list!({ ...all, filter: "favorites" }, ctx)).cards[0];
			assert.ok(updated);
			assert.deepEqual(updated.groups, ["Neighbors"]);
			assert.equal((await ref.remove!({ source, id: updated.id, revision: updated.revision }, ctx)).error, "");
			assert.equal((await ref.list!(all, ctx)).total, 0);
		});
	} finally {
		await k.close();
	}
});
