import assert from "node:assert/strict";
import { it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { ids, kindServer } from "@earendil-works/pi-roam/v1/testing";
import { Mailbox, Sender } from "../contract.ts";
import { mailPlugin } from "../plugin.ts";
import server from "../server.ts";

// Test the mailbox's effective grants, including inherited ticks, without starting a Pi.
it("Send mail adds sending without settings; Admin gives both to people and agents", async (t) => {
	const k = await kindServer(
		{ name: mailPlugin.name, root: fileURLToPath(new URL("../", import.meta.url)), server },
		Mailbox,
		context,
	);
	t.after(() => k.close());
	const ann = await k.person("Ann");
	const id = await k.thingIn(k.pi);
	const session = ids.session("assistant");
	const BY = { kind: "plugin", plugin: ids.plugin("test.maker") } as const;
	const worker = { kind: "worker", session } as const;
	for (const principal of [ann, worker]) {
		const party =
			principal.kind === "person"
				? { kind: "person" as const, person: ann.person }
				: { kind: "agent" as const, session };
		for (const [role, extra] of [
			["viewer", false],
			["editor", false],
			["editor", true],
			["editor", false],
			["admin", false],
		] as const) {
			await k.things.setRole(
				{ workspace: k.pi, thing: id, party, role, extras: extra ? [Sender.name] : [], by: BY, source: BY },
				context,
			);
			const grants = await k.granted(principal, k.pi, id);
			assert.equal(grants.includes("move"), role !== "viewer");
			assert.equal(grants.includes("agentUpdateDraft"), principal === worker && role !== "viewer");
			assert.equal(grants.includes("saveDraft"), principal === ann && role !== "viewer");
			for (const name of ["sendDraft", "retryFiling"])
				assert.equal(grants.includes(name), role === "admin" || extra, `${role}: ${name}`);
			for (const name of ["configure", "setFolders", "refresh", "testSending", "setSending"])
				assert.equal(grants.includes(name), role === "admin", `${role}: ${name}`);
		}
	}
});
