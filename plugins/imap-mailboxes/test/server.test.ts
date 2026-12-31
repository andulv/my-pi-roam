import assert from "node:assert/strict";
import { it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { kindServer } from "@earendil-works/pi-roam/v1/testing";
import { Mailbox } from "../contract.ts";
import { mailPlugin } from "../plugin.ts";
import server from "../server.ts";

it("viewers cannot organize; editors can organize but not configure or refresh", async () => {
	const k = await kindServer(
		{ name: mailPlugin.name, root: fileURLToPath(new URL("../", import.meta.url)), server },
		Mailbox,
		context,
	);
	try {
		const ann = await k.person("Ann");
		const id = await k.thingIn(k.pi);
		await k.role(k.pi, id, { kind: "person", person: ann.person }, "viewer");
		await k.holding(ann, k.pi, id, async (ref, _ctx) => {
			assert.equal(ref.configure, undefined);
			assert.equal(ref.googleRegistrations, undefined);
			assert.equal(ref.move, undefined);
			assert.equal(ref.mark_read, undefined);
			assert.equal(ref.move_folder, undefined);
			assert.equal(ref.trash, undefined);
			assert.equal(ref.create_folder, undefined);
			assert.equal(ref.setOrganizing, undefined);
			assert.equal(ref.startSignIn, undefined);
			assert.equal(ref.finishSignIn, undefined);
			assert.equal(ref.refresh, undefined);
			assert.ok(ref.run);
			assert.ok(ref.status);
		});
		await k.role(k.pi, id, { kind: "person", person: ann.person }, "editor");
		await k.holding(ann, k.pi, id, async (ref) => {
			assert.ok(ref.move);
			assert.ok(ref.mark_read);
			assert.ok(ref.move_folder);
			assert.ok(ref.trash);
			assert.ok(ref.create_folder);
			assert.ok(ref.status);
			assert.equal(ref.refresh, undefined);
			assert.equal(ref.configure, undefined);
			assert.equal(ref.googleRegistrations, undefined);
			assert.equal(ref.setOrganizing, undefined);
		});
	} finally {
		await k.close();
	}
});
