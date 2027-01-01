import MailComposer from "nodemailer/lib/mail-composer";
import { type DefaultTreeAdapterTypes, parseFragment } from "parse5";
import type { Draft, Letter } from "./contract.ts";
import { allowedLink } from "./markup.ts";
import { MailError } from "./process.ts";

const blocks = new Set("p div pre h1 h2 h3 h4 h5 h6 blockquote ul ol li table thead tbody tfoot caption tr".split(" "));
const inline = new Set("b strong i em u s code td th".split(" "));
const skip = new Set("head title script style noscript template object iframe svg math xml".split(" "));

export function escapeHtml(value: string) {
	return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
}

// Saved editor HTML and incoming mail are both untrusted. Parse without a DOM and
// rebuild only formatting and safe links. No styles, remote images or other resources.
export function renderBody(source: string, mode: "mime" | "editor" | "quote" = "mime") {
	const editor = mode === "editor";
	const text: string[] = [];
	let html = "";
	function lineBreak() {
		const last = text.at(-1);
		if (last && !last.endsWith("\n")) text.push("\n");
	}
	function visit(node: DefaultTreeAdapterTypes.ChildNode, depth: number) {
		if ("value" in node) {
			text.push(node.value);
			html += escapeHtml(node.value);
			return;
		}
		if (!("tagName" in node)) return;
		if (depth > 128) throw new MailError("Draft formatting is nested too deeply.");
		const tag = node.tagName;
		if (
			skip.has(tag) ||
			node.attrs.some(
				(a) =>
					a.name === "hidden" ||
					(a.name === "style" && /(?:display\s*:\s*none|visibility\s*:\s*hidden)/i.test(a.value)),
			)
		)
			return;
		if (tag === "img") {
			const alt = node.attrs.find((a) => a.name === "alt")?.value;
			if (alt) {
				text.push(alt);
				html += escapeHtml(alt);
			}
			return;
		}
		if (tag === "br" || tag === "hr") {
			html += `<${tag}>`;
			text.push(tag === "br" ? "\n" : "\n---\n");
			return;
		}
		const block = blocks.has(tag);
		const href = tag === "a" && node.attrs.find((a) => a.name === "href")?.value.trim();
		const link = href && allowedLink(href);
		// Keep Tiptap's safe editor attributes on a round trip through agent edits.
		// Rebuild them from constants or validated numbers, never copy arbitrary attributes.
		if (link) {
			const blank = editor && node.attrs.some((a) => a.name === "target" && a.value === "_blank");
			const target = blank ? ' target="_blank" rel="noopener noreferrer nofollow"' : "";
			html += `<a${target} href="${escapeHtml(href)}">`;
		} else if (
			editor &&
			tag === "blockquote" &&
			node.attrs.some((a) => a.name === "spellcheck" && a.value === "false")
		)
			html += '<blockquote spellcheck="false">';
		else if (editor && tag === "ol") {
			const start = node.attrs.find((a) => a.name === "start")?.value;
			html += start && /^-?\d{1,9}$/.test(start) ? `<ol start="${start}">` : "<ol>";
		} else if (block || inline.has(tag)) html += `<${tag}>`;
		if (block && node.parentNode?.nodeName !== "li") lineBreak();
		if (tag === "li") text.push("- ");
		for (const child of node.childNodes) visit(child, depth + 1);
		if (link) {
			html += "</a>";
			if (text.at(-1) !== href) text.push(` <${href}>`);
		} else if (block || inline.has(tag)) html += `</${tag}>`;
		if (block) lineBreak();
		if (tag === "td" || tag === "th") text.push("\t");
	}
	// A reply adds one more enclosing blockquote to the editable document.
	for (const node of parseFragment(source).childNodes) visit(node, mode === "quote" ? 1 : 0);
	return { text: text.join("").trimEnd(), html };
}

// Only a locked forward still has a separate original. Never re-fetch it or let
// markup in the note influence parsing of the original (or vice versa).
function forward(m: Letter) {
	const fields = [
		`From: ${m.from}`,
		`Date: ${new Date(m.date * 1000).toUTCString()}`,
		`Subject: ${m.subject}`,
		m.to && `To: ${m.to}`,
		m.cc && `Cc: ${m.cc}`,
	].filter(Boolean);
	const original = renderBody(m.html);
	const quote = original.text ? original.html : `<pre>${escapeHtml(m.plain)}</pre>`;
	const plain = m.plain.trimEnd() || original.text;
	return {
		text: `Forwarded message\n${fields.join("\n")}\n\n${plain}`,
		html: `<p><strong>Forwarded message</strong><br>${fields.map(escapeHtml).join("<br>")}</p><blockquote>${quote}</blockquote>`,
	};
}

export function checkHeaders(headers: string[]) {
	if (headers.some((s) => typeof s !== "string" || /[\0\r\n\u0085\u2028\u2029]/.test(s)))
		throw new MailError("Invalid draft header.");
}

export async function draftMime(draft: Draft, messageId: string): Promise<Buffer> {
	const { from, to, cc, bcc, subject, inReplyTo, references } = draft;
	checkHeaders([from, ...to, ...cc, ...bcc, subject, inReplyTo ?? "", ...(references ?? []), messageId]);
	if (!/^[^<>@\s]+@[^<>@\s]+$/.test(messageId)) throw new MailError("Invalid draft Message-ID.");
	let { text, html } = renderBody(draft.body ?? "");
	if (draft.mode === "forward" && draft.forwarded) {
		const original = forward(draft.forwarded);
		text = text ? `${text}\n\n${original.text}` : original.text;
		html += original.html;
	}
	// Supply only these explicit fields, never caller-controlled MIME options.
	const message = new MailComposer({
		from,
		to,
		cc,
		bcc,
		subject,
		inReplyTo,
		references,
		messageId,
		text: text || "\n",
		html: html || "<p></p>",
		newline: "win",
		disableFileAccess: true,
		disableUrlAccess: true,
	}).compile();
	message.keepBcc = true; // Editable draft only, never a message for delivery.
	return message.build();
}
