import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { kindServer } from "@earendil-works/pi-roam/v1/testing";
import { Calendar, type Query } from "../contract.ts";
import { blank } from "../model.ts";
import { calendarPlugin } from "../plugin.ts";
import { serverAt } from "../server.ts";

const all: Query = { query: "", from: "2027-01-01", to: "2027-02-01", zone: "UTC" };
it("separates calendars, supports local CRUD without registration plugins and enforces ticks", async (t) => {
	const path = await mkdtemp(join(tmpdir(), "test-calendar-"));
	t.after(() => rm(path, { recursive: true, force: true }));
	const server = serverAt(path);
	const k = await kindServer(
		{ name: calendarPlugin.name, root: fileURLToPath(new URL("../", import.meta.url)), server },
		Calendar,
		context,
	);
	try {
		const ann = await k.person("Ann");
		const person = { kind: "person" as const, person: ann.person };
		const pending = await k.thingIn(k.pi, "Work", { provider: "outlook" });
		await k.role(k.pi, pending, person, "editor");
		await k.holding(ann, k.pi, pending, async (ref, ctx) => {
			const { source, setup } = await ref.list!(all, ctx);
			assert.equal(setup, "outlook");
			assert.equal(ref.chooseLocal, undefined);
			assert.match((await ref.importEvents!({ source, content: "invalid", zone: "UTC" }, ctx)).error, /setup/);
		});
		await k.role(k.pi, pending, person, "admin");
		await k.holding(ann, k.pi, pending, async (ref, ctx) => {
			const { source } = await ref.list!(all, ctx);
			assert.equal((await ref.chooseLocal!({ source }, ctx)).error, "");
			const page = await ref.list!(all, ctx);
			assert.notEqual(page.source, source);
			assert.equal(page.setup, "");
			assert.equal(page.provider, "local");
			assert.ok((await ref.chooseLocal!({ source: page.source }, ctx)).error);
		});
		const id = await k.thingIn(k.pi),
			second = await k.thingIn(k.pi);
		await k.role(k.pi, id, person, "admin");
		await k.holding(ann, k.pi, id, async (ref, ctx) => {
			const { source, total } = await ref.list!(all, ctx);
			assert.equal(total, 0);
			for (const provider of ["google", "outlook"] as const) {
				const { choices, error } = await ref.registrations!({ provider }, ctx);
				assert.deepEqual(choices, []);
				assert.match(error, provider === "google" ? /Google/ : /Microsoft/);
			}
			const appointment = { id: "", revision: "", fields: { ...blank("2027-01-10", "UTC"), title: "Team" } };
			const saved = await ref.save!({ source, ...appointment }, ctx);
			assert.equal(saved.error, "");
			assert.ok(saved.id);
			const page = await ref.list!(all, ctx);
			assert.equal(page.events[0]?.id, saved.id);
			assert.ok(ref.revision!.value > 0);
			await k.holding(ann, k.pi, second, async (other, c) => {
				const p = await other.list!(all, c);
				assert.equal(p.total, 0);
				assert.notEqual(p.source, source);
				assert.ok((await other.save!({ source, ...appointment }, c)).error);
			});
		});
		await k.role(k.pi, id, person, "viewer");
		await k.holding(ann, k.pi, id, async (ref, ctx) => {
			assert.equal(ref.save, undefined);
			assert.equal(ref.disconnect, undefined);
			assert.equal(ref.registrations, undefined);
			assert.equal((await ref.list!(all, ctx)).total, 1);
		});
		await k.role(k.pi, id, person, "editor");
		await k.holding(ann, k.pi, id, async (ref, ctx) => {
			assert.equal(ref.refresh, undefined);
			assert.equal(ref.startSignIn, undefined);
			const { events, source } = await ref.list!(all, ctx);
			const prev = events[0];
			assert.ok(prev);
			const appointment = { id: prev.id, revision: prev.revision, fields: { ...prev.fields, title: "Revised" } };
			assert.equal((await ref.save!({ source, ...appointment }, ctx)).error, "");
			assert.match((await ref.save!({ source, ...appointment }, ctx)).error, /changed/);
			assert.match((await ref.remove!({ source, id: prev.id, revision: prev.revision }, ctx)).error, /changed/);
			const updated = (await ref.list!({ ...all, query: "revised" }, ctx)).events[0];
			assert.ok(updated);
			assert.equal(updated.fields.title, "Revised");
			assert.equal((await ref.remove!({ source, id: updated.id, revision: updated.revision }, ctx)).error, "");
			assert.equal((await ref.list!(all, ctx)).total, 0);
		});
	} finally {
		await k.close();
	}
});
