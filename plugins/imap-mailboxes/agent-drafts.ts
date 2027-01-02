import { randomUUID } from "node:crypto";
import { agentDraft, agentView, patchDraft } from "./agent-body.ts";
import type { DraftPatch, Letter } from "./contract.ts";
import * as drafts from "./drafts.ts";
import * as mail from "./index.ts";
import { MailError } from "./process.ts";
import type { Account } from "./sync.ts";

async function editable(root: string, id: string, folder?: string) {
	const dir = await drafts.resolveDir(root, id);
	const saved = await drafts.load(dir, id, folder);
	if (saved.submission) throw new MailError("This draft has already been submitted.");
	return { dir, ...saved };
}

// All paths, identity and reply headers come from the held mailbox, not
// tool input. Return editable contents only, not the locked original.
export async function get(root: string, config: Account, id: string) {
	const { draft, revision, state } = await editable(root, id, config.draftFolder);
	const { mode, from, to, cc, bcc, subject, inReplyTo } = draft;
	return {
		draft: {
			id,
			revision,
			state,
			mode,
			from,
			to,
			cc,
			bcc,
			subject,
			inReplyTo,
			lockedForward: !!draft.forwarded,
			omittedFiles: draft.omittedFiles ?? 0,
			...agentView(draft),
		},
	};
}
export async function create(
	root: string,
	config: Account,
	input: DraftPatch,
	reply?: { messageId: string; replyAll?: boolean },
) {
	const sender = config.email || (config.user.includes("@") ? config.user : "");
	if (!sender) throw new MailError("Set the mailbox email address before drafting.");
	let source: Letter | undefined;
	if (reply) {
		const letters = await mail.openMail(root, reply.messageId, false);
		source = letters.find((m) => m.id === reply.messageId);
		if (!source) throw new MailError("Original message not found. Use its exact bare Message-ID.");
		source.references = await mail.replyReferences(root, source.id);
	}
	const draft = agentDraft(sender, config.user, input, source, reply?.replyAll);
	const id = randomUUID();
	const { revision, state } = await drafts.save(drafts.draftDir(root), id, 0, draft, config.draftFolder, true);
	return { id, revision, state };
}
export async function update(root: string, config: Account, id: string, expected: number, input: DraftPatch) {
	const { dir, draft, revision } = await editable(root, id, config.draftFolder);
	if (expected !== revision)
		throw new MailError("Draft changed. Read the latest revision with get_draft before editing.");
	const result = await drafts.save(dir, id, expected, patchDraft(draft, input), config.draftFolder, true);
	return { id, revision: result.revision, state: result.state };
}
