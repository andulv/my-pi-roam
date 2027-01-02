import { randomUUID } from "node:crypto";
import MailComposer from "nodemailer/lib/mail-composer";
import { type DefaultTreeAdapterTypes, parseFragment } from "parse5";
import type { Draft, Letter } from "./contract.ts";
import { allowedLink } from "./markup.ts";
import { MailError } from "./process.ts";
import type { Account } from "./sync.ts";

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

function compose(draft: Draft, messageId: string, sending: boolean) {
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
		from: sending ? mailbox(from) : from,
		to: sending ? to.map(mailbox) : to,
		cc: sending ? cc.map(mailbox) : cc,
		bcc: sending ? bcc.map(mailbox) : bcc,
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
	message.keepBcc = true; // Draft or private Sent copy. Never pass this directly to SMTP.
	return message;
}

export async function draftMime(draft: Draft, messageId: string): Promise<Buffer> {
	return compose(draft, messageId, false).build();
}

// A reviewed chip must name exactly one mailbox. Don't let a permissive header
// parser guess at unfinished text, reinterpret groups or silently lose addresses.
const localPart = /^[a-z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[a-z0-9!#$%&'*+/=?^_`{|}~-]+)*$/i;
const domainLabel = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i;
function mailbox(chip: string) {
	const value = chip.trim();
	const pair = /^([^<>]*)<([^<>]+)>$/.exec(value);
	const name = pair?.[1].trim() ?? "";
	const address = pair?.[2] ?? value;
	const [local, ...domains] = address.split("@");
	const labels = domains[0]?.split(".");
	if (
		/[\p{Cc}\p{Bidi_Control}]/u.test(chip) ||
		!/^(?:[^,;:@"\\]*|"(?:[^"\\@]|\\["\\])*")$/.test(name) ||
		address.length > 254 ||
		local.length > 64 ||
		!localPart.test(local) ||
		domains.length !== 1 ||
		labels.length < 2 ||
		!labels.every((label) => domainLabel.test(label))
	)
		throw new MailError("Check each email address. Use one complete address per entry, like name@example.com.");
	return { name: name.startsWith('"') ? name.slice(1, -1).replace(/\\(.)/g, "$1") : name, address };
}

export type Outgoing = { id: string; sent: Buffer; wire: Buffer; from: string; to: string[] };

export async function outgoing(account: Account, draft: Draft): Promise<Outgoing> {
	const sender = account.email || account.user;
	if (!sender || draft.from !== sender || mailbox(sender).address !== sender)
		throw new MailError("The From address must match this mailbox. Check the email address in Settings.");
	if (!draft.to.length && !draft.cc.length && !draft.bcc.length)
		throw new MailError("Add a recipient before sending.");
	const id = `${randomUUID()}@${sender.split("@")[1]}`;
	try {
		const message = compose(draft, id, true);
		const { from, to } = message.getEnvelope();
		const refused = message.getRefusedAddresses();
		if (!from || !to.length || refused.from || refused.to.length)
			throw new MailError("Check the sender and all recipient addresses.");
		// Build once so Date, Message-ID, boundaries and bodies are byte-identical.
		// Strip only the top-level Bcc field including all its continuation lines.
		const sent = await message.build();
		const end = sent.indexOf("\r\n\r\n");
		const headers = sent.toString("latin1", 0, end).split(/\r\n(?![ \t])/);
		const visible = headers.filter((field) => !/^bcc:/i.test(field));
		if (end < 0 || headers.length - visible.length !== Number(!!draft.bcc.length))
			throw new MailError("Could not verify Bcc privacy. Check the recipient fields.");
		const wire = Buffer.concat([Buffer.from(visible.join("\r\n"), "latin1"), sent.subarray(end)]);
		return { id, sent, wire, from, to };
	} catch (error) {
		if (error instanceof MailError) throw error;
		throw new MailError("Could not prepare this message. Check the headers and formatting.");
	}
}
