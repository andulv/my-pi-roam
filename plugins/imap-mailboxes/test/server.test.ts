import assert from "node:assert/strict";
import { it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { ids, kindServer } from "@earendil-works/pi-roam/v1/testing";
import { Mailbox } from "../contract.ts";
import { mailPlugin } from "../plugin.ts";
import server from "../server.ts";

// Test the mailbox's effective grants, including inherited ticks, without starting a Pi.
it("only human admins get Send by role; Editor roles give mailbox drafting and organizing", async (t) => {
	const k = await kindServer(
		{ name: mailPlugin.name, root: fileURLToPath(new URL("../", import.meta.url)), server },
		Mailbox,
		context,
	);
	t.after(() => k.close());
	const ann = await k.person("Ann");
	const id = await k.thingIn(k.pi);
	const session = ids.session("assistant");
	for (const role of ["viewer", "editor", "admin"] as const) {
		await k.role(k.pi, id, { kind: "person", person: ann.person }, role);
		const human = await k.granted(ann, k.pi, id);
		assert.equal(human.includes("saveDraft"), role !== "viewer");
		assert.equal(human.includes("move"), role !== "viewer");
		assert.equal(human.includes("sendDraft"), role === "admin");
		assert.equal(human.includes("configure"), role === "admin");
		assert.equal(human.includes("setFolders"), role === "admin");
		await k.role(k.pi, id, { kind: "agent", session }, role);
		const agent = await k.granted({ kind: "worker", session }, k.pi, id);
		assert.equal(agent.includes("agentUpdateDraft"), role !== "viewer");
		assert.equal(agent.includes("move"), role !== "viewer");
		for (const name of [
			"listDrafts",
			"loadDraft",
			"saveDraft",
			"discardDraft",
			"setFolders",
			"sendDraft",
			"retryFiling",
			"configure",
			"testSending",
			"setSending",
		])
			assert.ok(!agent.includes(name), `${role} agent: ${name}`);
	}
});
