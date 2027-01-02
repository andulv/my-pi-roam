import { type DefaultTreeAdapterTypes, parseFragment } from "parse5";
import { prepareCompose } from "./compose-model.ts";
import type { Draft, DraftPatch, Letter } from "./contract.ts";
import { checkHeaders, escapeHtml, renderBody } from "./mime.ts";
import { MailError } from "./process.ts";

// A locked forward is a separate Letter, never part of the agent's document.
export function agentView(draft: Draft) {
	return renderBody(draft.body ?? "", "editor");
}

function lines(text: string) {
	return escapeHtml(text).replace(/\r\n?|\n/g, "<br>");
}

function body({ text, html }: DraftPatch) {
	if (text !== undefined && html !== undefined) throw new MailError("Provide either text or HTML, not both.");
	if (text !== undefined) return `<p>${lines(text)}</p>`;
	if (html !== undefined) return renderBody(html, "editor").html;
}

function headers(draft: Draft, { to, cc, bcc, subject }: DraftPatch) {
	const result = { ...draft };
	if (to !== undefined) result.to = to;
	if (cc !== undefined) result.cc = cc;
	if (bcc !== undefined) result.bcc = bcc;
	if (subject !== undefined) result.subject = subject;
	checkHeaders([
		result.from,
		...result.to,
		...result.cc,
		...result.bcc,
		result.subject,
		result.inReplyTo ?? "",
		...(result.references ?? []),
	]);
	return result;
}

export function agentDraft(from: string, user: string, input: DraftPatch, source?: Letter, replyAll = false): Draft {
	if (input.find !== undefined || input.replace !== undefined)
		throw new MailError("Only existing drafts can be patched.");
	// Check decoded headers before prepareCompose splits lists and trims whitespace.
	if (source) checkHeaders([source.from, source.replyTo ?? "", source.to, source.cc, source.subject]);
	const mode = source ? (replyAll ? "replyAll" : "reply") : "new";
	const draft = headers(
		{
			...prepareCompose(mode, [from, user], source),
			mode,
			from: from || (user.includes("@") ? user : ""),
			body: body(input) ?? "",
		},
		input,
	);
	if (source) {
		const date = new Date(source.date * 1000).toUTCString();
		const attribution = `<p>On ${date}, ${escapeHtml(source.from)} wrote:</p>`;
		const original = renderBody(source.html, "quote");
		const quote = original.text.trim() ? original.html : `<p>${lines(source.plain.trimEnd())}</p>`;
		draft.body = `${draft.body || "<p></p>"}${attribution}<blockquote>${quote}</blockquote>`;
		draft.omittedFiles = source.files.length;
	}
	return draft;
}

const marks = new Set("b strong i em u s code a".split(" "));
type Part = { text: string; start: number; end: number };

// Match decoded text, not tags, attributes or synthetic link targets in the
// plain alternative. Inline marks may split a phrase; cells and blocks may not.
function replaceOnce(html: string, find: string, replace: string) {
	let parts: Part[] = [];
	let edited: string | undefined;
	function finish(beforeQuote = false) {
		if (!parts.length) return;
		const run = parts;
		parts = [];
		const text = run.map((p) => p.text).join("");
		// Both composers put the attribution immediately above the blockquote.
		if (beforeQuote && (/^On .* wrote:$/s.test(text) || text.startsWith("Forwarded message\nFrom: "))) return;
		const index = text.indexOf(find);
		if (index < 0) return;
		if (edited !== undefined || text.indexOf(find, index + 1) >= 0)
			throw new MailError("Draft text matches more than once.");

		// Insert under the first character's marks. Splice only the matching
		// text nodes, leaving the rest of the sanitized HTML intact.
		let offset = 0;
		let cursor = 0;
		let result = "";
		for (const part of run) {
			const start = index - offset;
			const end = start + find.length;
			offset += part.text.length;
			if (start >= part.text.length || end <= 0) continue;
			result += html.slice(cursor, part.start);
			if (start >= 0) result += escapeHtml(part.text.slice(0, start)) + lines(replace);
			result += escapeHtml(part.text.slice(end));
			cursor = part.end;
		}
		edited = result + html.slice(cursor);
	}
	function visit(node: DefaultTreeAdapterTypes.ChildNode, beforeQuote = false) {
		if (node.nodeName === "#text" || node.nodeName === "br") {
			const location = node.sourceCodeLocation;
			if (!location) throw new MailError("Cannot locate draft text.");
			parts.push({
				text: "value" in node ? node.value : "\n",
				start: location.startOffset,
				end: location.endOffset,
			});
		} else if ("tagName" in node) {
			const block = !marks.has(node.tagName);
			if (block) finish();
			if (node.tagName !== "blockquote") for (const child of node.childNodes) visit(child);
			if (block) finish(beforeQuote);
		}
	}
	const { childNodes } = parseFragment(html, { sourceCodeLocationInfo: true });
	for (const [i, node] of childNodes.entries()) visit(node, childNodes[i + 1]?.nodeName === "blockquote");
	finish();
	if (edited === undefined) throw new MailError("Draft text not found outside quotes.");
	return edited;
}

export function patchDraft(draft: Draft, input: DraftPatch): Draft {
	const next = headers(draft, input);
	const { find, replace } = input;
	const whole = body(input);
	if (find !== undefined || replace !== undefined) {
		if (!find || replace === undefined || whole !== undefined)
			throw new MailError("Provide nonempty find and a replacement, without text or HTML.");
		next.body = replaceOnce(agentView(draft).html, find, replace);
	} else if (whole !== undefined) next.body = whole;
	else if ([input.to, input.cc, input.bcc, input.subject].every((field) => field === undefined))
		throw new MailError("Provide a draft change.");
	return next;
}
