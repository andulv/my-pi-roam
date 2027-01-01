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

it("makes a new draft with literal multiline text and only the supplied draft headers", () => {
	const input = {
		to: ["jo@example.org"],
		cc: ["sue@example.org"],
		bcc: ["me@example.org"],
		subject: "Notes",
		text: "<b>Hei</b> & Åse\r\n\n<sup>",
		from: "other@example.org",
		inReplyTo: source.id,
		forwarded: source,
	};
	const draft = agentDraft(me, user, input);
	assert.deepEqual(draft, {
		mode: "new",
		from: me,
		to: input.to,
		cc: input.cc,
		bcc: input.bcc,
		subject: input.subject,
		body: "<p>&lt;b&gt;Hei&lt;/b&gt; &amp; Åse<br><br>&lt;sup&gt;</p>",
	});
	assert.equal(agentView(draft).text, "<b>Hei</b> & Åse\n\n<sup>");
});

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

it("uses human reply-all rules and appends one editable, safely attributed quote after the answer", () => {
	const before = structuredClone(source);
	const draft = agentDraft(me, user, { html: "<p><em>Yes</em>!<script>" }, source, true);
	assert.equal(draft.mode, "replyAll");
	assert.deepEqual(draft.to, [source.replyTo, "Sue <sue@example.org>"]);
	assert.deepEqual(draft.cc, ["Lee <lee@example.org>"]);
	assert.deepEqual(draft.bcc, []);
	assert.equal(draft.subject, "Re: Travel");
	assert.equal(draft.inReplyTo, source.id);
	assert.deepEqual(draft.references, ["root@example.org", source.id]);
	assert.equal(draft.omittedFiles, 1);
	assert.equal(draft.forwarded, undefined);
	assert.match(
		draft.body!,
		/^<p><em>Yes<\/em>!<\/p><p>On .*, Peter &amp; Jo &lt;pj@example.org&gt; wrote:<\/p><blockquote><p>Original <strong>details<\/strong><\/p><\/blockquote>$/,
	);
	assert.deepEqual(patchDraft(draft, { text: "Only my reply" }), { ...draft, body: "<p>Only my reply</p>" });
	assert.deepEqual(source, before);
});

it("falls back to escaped plain quotes and never threads a synthetic ID", () => {
	const draft = agentDraft(
		me,
		user,
		{ text: "<Thanks>" },
		{ ...source, html: "<script>bad()</script>", id: "notmuch-sha1-123" },
	);
	assert.equal(draft.mode, "reply");
	assert.deepEqual(draft.to, [source.replyTo]);
	assert.deepEqual(draft.cc, []);
	assert.equal(draft.inReplyTo, undefined);
	assert.deepEqual(draft.references, source.references);
	assert.match(
		draft.body!,
		/^<p>&lt;Thanks&gt;<\/p>.+<blockquote><p>Original &lt;script&gt;<br>&amp; details<\/p><\/blockquote>$/,
	);
});

it("keeps a human editor's document byte-for-byte on header edits", () => {
	const draft = {
		...agentDraft(me, user, {}, source),
		body: '<p>Note</p><blockquote spellcheck="false"><p>Old</p></blockquote>',
	};
	const before = structuredClone(draft);
	const fields = { subject: "", to: [], cc: ["someone@example.org"] };
	assert.deepEqual(patchDraft(draft, fields), { ...before, ...fields });
	assert.deepEqual(draft, before);
});

it("edits a name in the reply without touching the attribution or the editor's formatting", () => {
	const draft = agentDraft(me, user, {}, source);
	const body =
		'<p>Hi Jo</p><ol start="3"><li><p><a target="_blank" rel="noopener noreferrer nofollow" href="https://example.org">Link</a></p></li></ol><p>On Friday, Jo wrote:</p><blockquote spellcheck="false"><p>Hi Jo</p></blockquote>';
	const changed = patchDraft({ ...draft, body }, { find: "Jo", replace: "Peter" });
	assert.equal(changed.body, body.replace("Jo", "Peter"));
	assert.throws(() => patchDraft(draft, { find: "Peter", replace: "Jo" }), MailError);
});

it("replaces a single literal phrase across marks, not link targets, nested quotes or adjacent blocks", () => {
	const html =
		'<p><strong>Hi &amp; bye</strong> now <a href="https://example.org/bye">link</a></p><blockquote><blockquote><p>Hi &amp; bye now</p></blockquote></blockquote><p>End</p>';
	const draft = agentDraft(me, user, { html });
	const changed = patchDraft(draft, { find: "& bye now", replace: "$& <x>\nÅ" });
	assert.equal(
		changed.body,
		html.replace("&amp; bye</strong> now", () => "$&amp; &lt;x&gt;<br>Å</strong>"),
	);
	assert.equal(patchDraft(draft, { find: "bye", replace: "" }).body, html.replace("bye", ""));
	assert.equal(draft.body, html);
	for (const find of ["https://example.org/bye", "blockquote", "linkEnd", "missing"])
		assert.throws(() => patchDraft(draft, { find, replace: "x" }), MailError);
});

it("never returns or replaces a locked original, even on whole-body updates", () => {
	const draft: Draft = { ...agentDraft(me, user, { text: "Note" }), mode: "forward", forwarded: source };
	assert.deepEqual(agentView(draft), { html: "<p>Note</p>", text: "Note" });
	assert.throws(() => patchDraft(draft, { find: "Original", replace: "Edited" }), MailError);
	assert.deepEqual(patchDraft(draft, { html: "<p>New</p>" }), { ...draft, body: "<p>New</p>" });
});

it("rejects bad change combinations, quote-only and ambiguous matches, without echoing content", () => {
	const draft = agentDraft(me, user, { html: "<p>aaa private</p><p>private</p>" }, source);
	for (const input of [
		{},
		{ text: "", html: "" },
		{ find: "private" },
		{ replace: "private" },
		{ find: "", replace: "" },
		{ find: "private", replace: "" },
		{ find: "aa", replace: "" },
		{ find: "Original", replace: "" },
		{ find: "aaa", replace: "", text: "" },
		{ find: "aaa", replace: "", html: "" },
	])
		assert.throws(
			() => patchDraft(draft, input),
			(e) => e instanceof MailError && !e.message.includes("private"),
		);
	assert.throws(() => agentDraft(me, user, { find: "x", replace: "" }), MailError);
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
