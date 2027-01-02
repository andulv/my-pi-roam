import type { Letter } from "./contract.ts";

export type ComposeMode = "new" | "reply" | "replyAll" | "forward";

type ComposeHeaders = {
	to: string[];
	cc: string[];
	bcc: string[];
	subject: string;
	inReplyTo?: string;
	references?: string[];
};

// Split a decoded header or pasted list into chips. Keep incomplete addresses editable.
export function parseAddresses(header: string): string[] {
	const addresses: string[] = [];
	const lastGroupEnd = header.lastIndexOf(";");
	let start = 0;
	let quoted = false;
	let angle = false;
	let comment = 0;
	for (let i = 0; i < header.length; i++) {
		const c = header[i];
		if (c === "\\" && (quoted || comment)) i++;
		else if (!quoted && c === "(") comment++;
		else if (comment) {
			if (c === ")") comment--;
		} else if (c === '"') quoted = !quoted;
		else if (!quoted) {
			if (c === "<") angle = true;
			else if (c === ">") angle = false;
			// Skip a group label, e.g. Undisclosed recipients:;
			else if (!angle && c === ":" && i < lastGroupEnd) start = i + 1;
			else if (!angle && /[,;\r\n]/.test(c)) {
				addresses.push(header.slice(start, i).trim());
				start = i + 1;
			}
		}
	}
	addresses.push(header.slice(start).trim());
	return addresses.filter(Boolean);
}

export function addressKey(value: string): string {
	const mailbox = value.replace(/\([^()]*\)/g, "").trim();
	return (/<([^<>]*)>$/.exec(mailbox)?.[1] ?? mailbox).trim().toLowerCase();
}

export function prepareCompose(mode: ComposeMode, identities: string[], message?: Letter): ComposeHeaders {
	const draft: ComposeHeaders = { to: [], cc: [], bcc: [], subject: "" };
	if (!message || mode === "new") return draft;
	const subject = message.subject.trim();
	if (mode === "forward") {
		draft.subject = `Fwd: ${subject.replace(/^(?:fwd?\s*:\s*)+/i, "")}`.trimEnd();
		return draft;
	}

	draft.subject = `Re: ${subject.replace(/^(?:re\s*:\s*)+/i, "")}`.trimEnd();
	// Notmuch generates a local ID when the message has no Message-ID header.
	const references = new Set(message.references);
	if (message.id && !/^notmuch-sha1-[0-9a-f]+$/i.test(message.id)) {
		draft.inReplyTo = message.id;
		references.add(message.id);
	}
	if (references.size) draft.references = [...references];

	const self = new Set(identities.map(addressKey));
	const seen = new Set(self);
	function add(field: string[], header: string) {
		for (const address of parseAddresses(header)) {
			const key = addressKey(address);
			if (seen.has(key) || !key.includes("@")) continue;
			seen.add(key);
			field.push(address);
		}
	}
	add(draft.to, message.replyTo?.trim() || message.from);
	// On a sent message, continue the conversation with the original recipients instead of ourselves.
	if (mode === "replyAll" || (!draft.to.length && self.has(addressKey(message.from)))) add(draft.to, message.to);
	if (mode === "replyAll") add(draft.cc, message.cc);
	return draft;
}
