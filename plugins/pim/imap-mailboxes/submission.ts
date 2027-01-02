import { randomUUID } from "node:crypto";
import { rename, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Sending, SendResult } from "./contract.ts";
import { copies, retireSentDraft } from "./draft-sync.ts";
import * as drafts from "./drafts.ts";
import { requireFolder } from "./organize.ts";
import { MailError, problem } from "./process.ts";
import { type Outgoing, outgoing } from "./smtp.ts";
import { type Account, index, sentBox } from "./sync.ts";

export async function checkSending(root: string, config: Account, settings: Sending) {
	if (config.microsoft && config.microsoft.binding?.purpose !== "imap-smtp")
		throw new MailError("Sign in with Microsoft to allow SMTP sending.");
	if (!/^[^@\s]+@[^@\s]+$/.test(config.email || config.user))
		throw new MailError("Set the sending email address first.");
	if (settings.sentFolder) {
		sentBox({ ...config, sending: settings });
		await requireFolder(root, settings.sentFolder);
	}
}
type Transport = {
	submit: (message: Outgoing) => Promise<"accepted" | "rejected" | "unknown">;
	push: (step: "sent" | "retire") => Promise<void>;
};
// Move the single persisted Sent MIME file exactly once. If a push fails or
// is interrupted, look for the same Maildir key, never create another copy.
async function fileSent(root: string, dir: string, delivery: drafts.Delivery, push: Transport["push"]) {
	const { folder, key } = delivery;
	if (!folder) return;
	await requireFolder(root, folder);
	const path = join(root, "Maildir", folder);
	const src = drafts.spool(dir, key);
	try {
		await rename(src, join(path, "cur", `${Math.floor(Date.now() / 1000)}.${key}.pisent:2,S`));
	} catch (e) {
		if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
	}
	const copy = (await copies(path, true)).get(key);
	if (!copy || copy.flags.includes("T"))
		throw new MailError("Cannot identify the Sent copy. Check Sent before continuing.");
	if (!copy.paired) {
		await push("sent");
		if (!(await copies(path, true)).get(key)?.paired) throw new MailError("Sent folder upload not confirmed.");
	}
}
const unknown: SendResult = {
	outcome: "unknown",
	error: "Check Sent and the recipients before considering a new message. Pi will not resend.",
};
const accepted = (error: string): SendResult => ({ outcome: "accepted", error });
const rejected = (error: string): SendResult => ({ outcome: "rejected", error });

// Caller holds the mailbox operation lock (authentication, synchronization
// and filing). CAS protects the exact draft against local or agent edits.
export async function deliver(
	root: string,
	config: Account,
	ref: drafts.Ref,
	revision: number,
	retry: boolean,
	transport: Transport,
): Promise<SendResult> {
	const settings = config.sending;
	if (!settings) return rejected("Sending is disabled for this mailbox.");
	const saved = await drafts.pending(ref, revision);
	let delivery = saved.delivery;
	if (delivery) {
		if (!delivery.accepted) return unknown;
		if (!retry) return accepted("Already accepted. Retry filing only.");
		if (delivery.folder !== settings.sentFolder)
			return accepted("Restore the original Sent folder to finish filing.");
	} else {
		if (retry) return rejected("No accepted message to file.");
		await checkSending(root, config, settings);
		if (saved.sync?.key && saved.sync.folder !== config.draftFolder)
			throw new MailError("Restore the original Drafts folder to retire the linked draft, or save a new copy.");
		const message = await outgoing(config, saved.draft);
		const key = randomUUID();
		delivery = { key, folder: settings.sentFolder, messageId: message.id, accepted: false };
		await drafts.reserve(ref, revision, delivery);
		const path = drafts.spool(ref.dir, key);
		let result: "accepted" | "unknown" | "rejected" = "unknown";
		let reason = "The SMTP server rejected this message. Check the recipients and try again.";
		try {
			try {
				if (delivery.folder)
					await writeFile(path, message.sent, { mode: 0o600, flag: "wx", flush: true }).catch(() => {
						throw new MailError("Could not save a local Sent copy. Check Pi storage.");
					});
				result = await transport.submit(message);
			} catch (e) {
				// SMTP only throws MailError for definite pre-acceptance failures.
				result = e instanceof MailError ? "rejected" : "unknown";
				reason = problem(e);
			}
			if (result === "unknown") return unknown;
			if (result === "rejected") {
				await unlink(path).catch(() => {});
				await drafts.finish(ref, revision, key, "rejected");
				return rejected(reason);
			}
			await drafts.finish(ref, revision, key, "accepted");
			delivery.accepted = true;
		} catch {
			return result !== "accepted"
				? unknown
				: accepted("Could not record acceptance. Check Sent; do not send again.");
		} finally {
			drafts.release(key);
		}
	}
	try {
		await fileSent(root, ref.dir, delivery, transport.push);
		if (saved.sync?.key) {
			if (saved.sync.folder !== config.draftFolder)
				throw new MailError("Restore the linked Drafts folder to finish cleanup.");
			await retireSentDraft(root, saved.sync.folder, saved.sync.key, () => transport.push("retire"));
		}
		if (delivery.folder || saved.sync?.key) await index(root);
		await drafts.finish(ref, revision, delivery.key, "filed");
		return { outcome: "filed", error: "" };
	} catch (e) {
		return accepted(`Sent filing or draft cleanup incomplete. ${problem(e)}`);
	}
}
