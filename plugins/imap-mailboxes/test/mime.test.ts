import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it, type TestContext } from "node:test";
import type { Draft, Letter } from "../contract.ts";
import { openMail } from "../index.ts";
import { draftMime } from "../mime.ts";
import { index, prepare } from "../sync.ts";

const id = "885d4c45-02e7-43e6-a2e2-93d9bf463ecc@draft.pi.invalid";
const empty: Draft = { mode: "new", from: "", to: [], cc: [], bcc: [], subject: "" };

// Decode both alternatives with the same local reader used for ordinary mail.
async function readBack(t: TestContext, draft: Draft) {
	const bytes = await draftMime(draft, id);
	assert.ok(Buffer.isBuffer(bytes));
	const root = await mkdtemp(join(tmpdir(), "draft-mime-"));
	t.after(() => rm(root, { recursive: true, force: true }));
	await prepare(root);
	await writeFile(join(root, "Maildir", "draft"), bytes);
	await index(root);
	const [letter] = await openMail(root, id, false);
	assert.equal(letter.id, id);
	return {
		letter,
		headers: bytes
			.toString()
			.split("\r\n\r\n")[0]
			.replace(/\r\n[ \t]+/g, " "),
	};
}

it("round-trips a UTF-8 reply, references, Bcc and both body alternatives", async (t) => {
	const draft: Draft = {
		mode: "replyAll",
		from: "Me <me@example.org>",
		to: ["Åse <ase@example.org>", "jo@example.org"],
		cc: ["other@example.org"],
		bcc: ["hidden@example.org"],
		subject: "Re: Blåbær på kjøkkenet",
		inReplyTo: "parent@example.org",
		references: ["first@example.org", "parent@example.org"],
		body: '<p>Hei <strong>Åse</strong>!</p><ul><li><p>Én</p></li><li><p>To</p></li></ul><blockquote><p>Se <a href="https://example.org/?a=1&amp;b=2">her</a></p></blockquote>',
	};
	const { headers, letter } = await readBack(t, draft);
	assert.match(headers, /^Content-Type: multipart\/alternative;/m);
	assert.match(headers, /^Bcc: hidden@example.org$/m);
	assert.match(headers, /^In-Reply-To: <parent@example.org>$/m);
	assert.match(headers, /^References: <first@example.org> <parent@example.org>$/m);
	assert.equal(letter.from, draft.from);
	assert.equal(letter.to, draft.to.join(", "));
	assert.equal(letter.cc, draft.cc[0]);
	assert.equal(letter.subject, draft.subject);
	assert.equal(letter.html.trim(), draft.body);
	assert.equal(letter.plain.trim(), "Hei Åse!\n- Én\n- To\nSe her <https://example.org/?a=1&b=2>");
});

it("allows empty and incomplete drafts without inventing addresses or mutating the working copy", async () => {
	for (const to of [[], ["unfinished@", "friend@example.org"]]) {
		const draft = { ...empty, to };
		const before = structuredClone(draft);
		const raw = (await draftMime(draft, id)).toString();
		assert.ok(raw.includes(`Message-ID: <${id}>\r\n`));
		assert.match(raw, /Content-Type: text\/plain; charset=utf-8/);
		assert.match(raw, /Content-Type: text\/html; charset=utf-8/);
		if (to.length) assert.match(raw, /^To: friend@example.org$/m);
		else assert.doesNotMatch(raw, /^(From|To|Subject):/m);
		assert.deepEqual(draft, before);
	}
});

it("rejects injection in every caller-supplied header, including threading and message IDs", async () => {
	const bad = "private@example.org\r\nBcc: other@example.org";
	for (const patch of [
		{ from: bad },
		{ to: [bad] },
		{ cc: [bad] },
		{ bcc: [bad] },
		{ subject: bad },
		{ inReplyTo: bad },
		{ references: [id, bad] },
		{ subject: "a\rb" },
		{ subject: "a\nb" },
		{ subject: "a\0b" },
	])
		await assert.rejects(draftMime({ ...empty, ...patch }, id), { message: "Invalid draft header." });
	for (const invalid of [bad, "", `<${id}>`, `${id} ${id}`])
		await assert.rejects(draftMime(empty, invalid), /Invalid draft/);
});

const forward: Draft = { ...empty, from: "me@example.org", mode: "forward" };
const forwarded: Letter = {
	id: "original@example.org",
	from: "Jo <jo@example.org>",
	to: "former@example.org",
	cc: "",
	date: 1,
	subject: "Original <img src=x>",
	plain: "Original plain <script> & text",
	html: '<p onclick="evil()"><b>Original HTML</b></p><img src="https://tracker.invalid/"><style>bad</style><script>bad</script>',
	files: [{ part: 2, size: 10, name: "original.txt" }],
};

it("renders a locked forward separately, without active content, resource loads or recipient carry-over", async (t) => {
	const draft = {
		...forward,
		forwarded,
		body: '<p style="color:red">Note <a href="jav&#x61;script:bad">first</a><img src="file:///bad"></p><script>',
		// These are not draft fields and must never reach the MIME builder.
		raw: "bad",
		attachments: [{ path: "/nonexistent" }],
		headers: { "X-Injected": "bad" },
	};
	const before = structuredClone(draft);
	const { headers, letter } = await readBack(t, draft);
	assert.deepEqual(draft, before);
	assert.doesNotMatch(headers, /former|original|X-Injected/i);
	assert.deepEqual(letter.files, []);
	assert.match(letter.plain, /Note first\n\nForwarded message\nFrom: Jo <jo@example.org>/);
	assert.ok(letter.plain.includes(forwarded.plain));
	assert.match(
		letter.html,
		/Note first<\/p>.*Forwarded message.*Original &lt;img src=x&gt;.*<blockquote><p><b>Original HTML<\/b>/s,
	);
	assert.doesNotMatch(letter.html, /script|style|onclick|<img|file:|tracker|bad/i);
});

it("renders HTML-only originals as text too, keeping link targets and image descriptions", async (t) => {
	const html =
		'<p style="display:none">Preview</p><p><img src="cid:hidden" alt="A &amp; B">: <a href="https://example.org/">Details</a></p>';
	const { letter } = await readBack(t, { ...forward, forwarded: { ...forwarded, plain: "", html } });
	assert.match(letter.plain.trim(), /A & B: Details <https:\/\/example.org\/>$/);
	assert.match(letter.html, /A &amp; B: <a href="https:\/\/example.org\/">Details<\/a>/);
	assert.doesNotMatch(letter.plain + letter.html, /Preview|cid:hidden/);
});

it("escapes plain-only originals in HTML, and does not re-add originals after unlocking", async (t) => {
	const { letter } = await readBack(t, { ...forward, forwarded: { ...forwarded, html: "" } });
	assert.match(letter.html, /Original plain &lt;script&gt; &amp; text/);
	const edited = await readBack(t, { ...forward, body: "<p>Edited</p>" });
	assert.equal(edited.letter.plain.trim(), "Edited");
	assert.equal(edited.letter.html.trim(), "<p>Edited</p>");
});
