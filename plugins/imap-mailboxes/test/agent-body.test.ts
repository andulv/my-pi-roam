import assert from "node:assert/strict";
import { it } from "node:test";
import { agentDraft, agentView, patchDraft } from "../agent-body.ts";
import type { Draft, Letter } from "../contract.ts";
import { MailError } from "../process.ts";

const me = "Me <me@example.org>";
const user = "alias@example.org";
const source: Letter = {
	id: "parent@example.org",
	references: ["root@example.org"],
	date: 0,
	from: "Peter & Jo <pj@example.org>",
	replyTo: '"Jo, Åse" <jo@example.org>',
	to: "me@example.org, Sue <sue@example.org>, JO@example.org",
	cc: "ALIAS@example.org, sue@example.org, Lee <lee@example.org>",
	subject: "Re: RE: Travel",
	plain: "Original <script>\r\n& details",
	html: '<p onclick="bad()">Original <strong>details</strong></p><img src="https://tracker.invalid">',
	files: [{ part: 2, name: "photo.jpg", size: 100 }],
};

it("sanitizes rich bodies on create, update and read without losing tables or safe links", () => {
	const html = `<script>bad()</script><style>bad</style><p hidden>bad</p><p style="display: none">bad</p><svg>bad</svg><iframe src="bad"></iframe><p onclick="bad()"><a href="jav&#x61;script:bad">No</a> <a target="bad" href="https://example.org/?a=1&amp;b=2">Yes</a></p><table background="bad"><tr><th>Qty</th><td><p><u>12</u></p></td></tr></table><img src="https://tracker.invalid">`;
	const safe =
		'<p>No <a href="https://example.org/?a=1&amp;b=2">Yes</a></p><table><tbody><tr><th>Qty</th><td><p><u>12</u></p></td></tr></tbody></table>';
	const draft = agentDraft(me, user, { html });
	assert.equal(draft.body, safe);
	assert.equal(patchDraft(draft, { html }).body, safe);
	assert.equal(agentView({ ...draft, body: html }).html, safe);
	assert.doesNotMatch(agentView({ ...draft, body: html }).text, /bad|tracker/);
});

it("replaces only unambiguous reply text, never the attribution or quote", () => {
	const draft = agentDraft(me, user, {}, source);
	const body =
		'<p>Hi Jo</p><ol start="3"><li><p><a target="_blank" rel="noopener noreferrer nofollow" href="https://example.org">Link</a></p></li></ol><p>On Friday, Jo wrote:</p><blockquote spellcheck="false"><p>Hi Jo</p></blockquote>';
	const changed = patchDraft({ ...draft, body }, { find: "Jo", replace: "Peter" });
	assert.equal(changed.body, body.replace("Jo", "Peter"));
	assert.throws(() => patchDraft({ ...draft, body: "<p>Jo and Jo</p>" }, { find: "Jo", replace: "Peter" }), MailError);
	assert.throws(() => patchDraft(draft, { find: "Peter", replace: "Jo" }), MailError);
});

it("never returns or replaces a locked original, even on whole-body updates", () => {
	const draft: Draft = { ...agentDraft(me, user, { text: "Note" }), mode: "forward", forwarded: source };
	assert.deepEqual(agentView(draft), { html: "<p>Note</p>", text: "Note" });
	assert.throws(() => patchDraft(draft, { find: "Original", replace: "Edited" }), MailError);
	assert.deepEqual(patchDraft(draft, { html: "<p>New</p>" }), { ...draft, body: "<p>New</p>" });
});

it("rejects header injection before splitting recipients, saving updates or copying references", () => {
	const bad = "private@example.org\r\nBcc: another@example.org";
	const draft = agentDraft(me, user, {});
	for (const input of [{ subject: bad }, { to: [bad] }, { cc: [bad] }, { bcc: [bad] }]) {
		assert.throws(() => agentDraft(me, user, input), MailError);
		assert.throws(() => patchDraft(draft, input), MailError);
	}
	assert.throws(() => agentDraft(bad, user, {}), MailError);
	for (const change of [{ replyTo: bad }, { references: [bad] }, { id: bad }, { from: bad }, { subject: "x\u2028y" }])
		assert.throws(() => agentDraft(me, user, {}, { ...source, ...change }), { message: "Invalid draft header." });
});
