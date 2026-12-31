import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import { groupsOf, type PaneId } from "@earendil-works/pi-roam/v1/web/layout";
import {
	atPiece,
	NOTHING,
	type Pin,
	type Pinned,
	parsePinned,
	partPane,
	pinPane,
	sessionPane,
	thingPane,
	unpinPanes,
} from "../pins.ts";

const session = ids.session("a");
const kind = ids.kind("acme.mail.box");
const from = ids.workspace("home");
const chat: [PaneId, Pin] = [sessionPane(session), { kind: "session", session }];
const thing = (id: string): [PaneId, Pin] => {
	const made = ids.thing(id, { name: kind } as never);
	return [thingPane(made), { kind: "thing", thing: made, from, piece: [] }];
};
const mail = thing("mail");
const drive = thing("drive");
const terminal: [PaneId, Pin] = [
	partPane(session, "pi.terminals.pane"),
	{ kind: "part", session, part: "pi.terminals.pane", piece: ["t1"] },
];
const pinned = (...pins: [PaneId, Pin][]) =>
	pins.reduce<Pinned>((now, [pane, pin]) => pinPane(now, pane, pin), NOTHING);
const groups = ({ tree }: Pinned) => (tree === null ? [] : groupsOf(tree).map(({ tabs }) => tabs));

describe("pinning", () => {
	it("puts a chat at the start and anything else at the end, by the first pin", () => {
		assert.equal(pinned(chat).side, "start");
		assert.equal(pinned(mail).side, "end");
		assert.equal(pinned(chat, mail).side, "start");
		assert.equal(pinned(terminal, chat).side, "end");
	});
	it("shows two one below the other, and further ones as tabs of the second", () => {
		assert.deepEqual(groups(pinned(chat, mail)), [[chat[0]], [mail[0]]]);
		assert.deepEqual(groups(pinned(chat, mail, drive, terminal)), [[chat[0]], [mail[0], drive[0], terminal[0]]]);
	});
	it("pins a pane once", () => {
		assert.deepEqual(groups(pinned(chat, mail, chat)), [[chat[0]], [mail[0]]]);
	});
	it("leaves nothing behind when the last goes, and the next one chooses the side anew", () => {
		const none = unpinPanes(pinned(chat, mail), [chat[0], mail[0]]);
		assert.equal(none.tree, null);
		assert.deepEqual(none.pins, {});
		assert.equal(pinPane(none, ...mail).side, "end");
	});
	it("keeps where a view is inside itself", () => {
		const moved = atPiece(pinned(mail), mail[0], ["inbox", "7"]);
		assert.deepEqual((moved.pins[mail[0]] as { piece: unknown }).piece, ["inbox", "7"]);
		assert.equal(atPiece(moved, mail[0], ["inbox", "7"]), moved);
	});
});

describe("reading the stored pins", () => {
	const stored = (value: unknown) => parsePinned(JSON.parse(JSON.stringify(value)));
	it("answers what was stored", () => {
		const all = { ...pinned(chat, mail, terminal), share: 0.35 };
		assert.deepEqual(stored(all), all);
		assert.deepEqual(stored(NOTHING), NOTHING);
	});
	it("drops a pin it can't read with its pane, and keeps the others", () => {
		const all = pinned(chat, mail);
		const read = stored({ ...all, pins: { ...all.pins, [mail[0]]: { kind: "thing", thing: 3 } } });
		assert.deepEqual(read, pinned(chat));
	});
	it("holds the width in its bounds and refuses what is no record", () => {
		assert.equal(stored({ ...pinned(chat), share: 7 })?.share, 0.8);
		assert.equal(stored({ ...pinned(chat), share: "wide" })?.share, 0.5);
		assert.equal(stored("x"), undefined);
		assert.deepEqual(stored({ tree: { kind: "nonsense" }, pins: 4 }), NOTHING);
	});
});
