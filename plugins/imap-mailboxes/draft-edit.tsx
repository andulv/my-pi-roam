import { plugin, type SlotHandle, slotOf, useAction, useHost, usePageSlot } from "@earendil-works/pi-roam/v1/web";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Composer } from "./composer.tsx";
import type { Draft, DraftState, Submission } from "./contract.ts";
import s from "./mail.module.css";
import { draftStamp } from "./mailbox-status.ts";
import type { MailView } from "./web.tsx";

const mail = plugin("catherder.imap-mailboxes");
export type Copy = Pick<MailView, "workspace" | "thing"> & {
	draft: Draft;
	revision: number;
	state?: DraftState;
	shared?: boolean;
	agentCreated?: boolean;
	shareError?: string;
	reset?: number;
	updated?: boolean;
	dirty?: boolean;
	saving?: boolean;
	closing?: "discard" | "copy";
	sending?: boolean;
	submission?: Submission;
	sendError?: string;
	error?: string;
};
export const copies = mail.pageSlot<Copy | undefined>("compose-preview", { initial: undefined });
export const changes = mail.pageSlot<number>("draft-changes", { initial: 0 });
export const failed = mail.pageSlot<string[]>("unsaved-drafts", { initial: [] });

// The page can outlive the editor: keep the reload warning through a tab's
// final write and until any failed write is recovered or explicitly discarded.
const pending = mail.pageSlot<string[]>("dirty-drafts", { initial: [] });
const notice = mail.pageSlot<{ text: string } | undefined>("submission-notice", { initial: undefined });
export function DraftGuard() {
	const [ids] = usePageSlot(pending);
	const [message, show] = usePageSlot(notice);
	useEffect(() => {
		if (!message) return;
		const timer = setTimeout(() => show(undefined), 4500);
		return () => clearTimeout(timer);
	}, [message, show]);
	useEffect(() => {
		if (!ids.length) return;
		function warn(e: BeforeUnloadEvent) {
			e.preventDefault();
			e.returnValue = true;
		}
		window.addEventListener("beforeunload", warn);
		return () => window.removeEventListener("beforeunload", warn);
	}, [ids.length]);
	return message && <output className={s.submissionNotice}>{message.text}</output>;
}

// A reader and an open pane may refer to the same draft. One write at a time
// per page and UUID. Across pages the server checks the expected revision.
const writes = new WeakMap<SlotHandle<Copy | undefined>, Promise<boolean>>();
const views = new WeakMap<SlotHandle<Copy | undefined>, number>();

type Props = MailView & { id: string; rename?: (id: string, subject: string) => void; close: () => void };
export function DraftEditor(props: Props) {
	const [item, set] = usePageSlot(copies, props.id);
	const { held, id, workspace, thing, close, rename } = props;
	const api = held.can.compose!;
	const { overlap } = useAction(held);
	const [error, fail] = useState("");
	const subject = item?.draft.subject;
	useEffect(() => {
		if (subject !== undefined) rename?.(id, subject.trim().slice(0, 160));
	}, [id, rename, subject]);
	const loaded = !!item;
	useEffect(() => {
		if (loaded || error) return;
		let active = true;
		void overlap((ctx) => api.loadDraft({ id }, ctx)).then((r) => {
			if (!active) return;
			if (r.kind === "failed") return fail(r.error);
			const { draft, error, revision, state, shared, agentCreated, submission } = r.value;
			if (error || !draft) return fail(error || "Draft not found.");
			set((old) => old ?? { workspace, thing, draft, revision, state, shared, agentCreated, submission });
		});
		return () => {
			active = false;
		};
	}, [loaded, api, overlap, id, set, workspace, thing, error]);
	if (!item)
		return (
			<div className={s.hint}>
				{error ? (
					<>
						<span role="alert">{error}</span>{" "}
						<button type="button" onClick={() => fail("")}>
							Retry
						</button>{" "}
						<button type="button" onClick={close}>
							Back to mail
						</button>
					</>
				) : (
					"Opening draft…"
				)}
			</div>
		);
	if (item.thing !== thing || item.workspace !== workspace) return <p className={s.hint}>Draft unavailable.</p>;
	return <Editing {...props} item={item} />;
}

function Editing({ id, held, item, workspace, thing, close, status, pollError }: Props & { item: Copy }) {
	const host = useHost();
	const { overlap } = useAction(held);
	const api = held.can.compose!;
	const cell = slotOf(host, copies, id);
	const failures = slotOf(host, failed, thing);
	const unsaved = slotOf(host, pending);
	useLayoutEffect(() => {
		if (item.dirty) unsaved.set((ids) => (ids.includes(id) ? ids : [...ids, id]));
	}, [item.dirty, unsaved, id]);
	function refresh() {
		slotOf(host, changes, thing).set((n) => n + 1);
	}
	const clearError = useCallback(() => {
		unsaved.set((ids) => (ids.includes(id) ? ids.filter((key) => key !== id) : ids));
		failures.set((ids) => (ids.includes(id) ? ids.filter((key) => key !== id) : ids));
	}, [unsaved, failures, id]);
	const reload = useCallback(
		async (current: Copy, active: () => boolean = () => true) => {
			if (current.sending || current.submission) return;
			const r = await overlap((ctx) => api.loadDraft({ id }, ctx));
			// Even an explicitly confirmed reload must not discard typing since the click.
			if (!active() || cell.read() !== current) return;
			if (r.kind === "failed") return cell.set({ ...current, error: r.error });
			const { draft, error, revision, state, shared, agentCreated, submission } = r.value;
			if (error || !draft) return cell.set({ ...current, error: error || "Draft not found." });
			cell.set({
				workspace,
				thing,
				draft,
				revision,
				state,
				shared,
				agentCreated,
				submission,
				reset: (current.reset ?? 0) + 1,
				updated: true,
			});
			clearError();
		},
		[api, overlap, id, cell, workspace, thing, clearError],
	);
	const stamp = status && draftStamp(status);
	const cooperative = status?.agentDrafts || item.shared || item.agentCreated;
	const previous = useRef(cooperative ? undefined : stamp);
	useEffect(() => {
		if (!stamp || stamp === previous.current || !item.revision || item.dirty || item.saving || item.closing) return;
		if (item.sending || item.submission) return;
		if (!cooperative && !status?.sending && (!item.state || item.state === "conflict")) return;
		let active = true;
		void overlap((ctx) => api.listDrafts({}, ctx)).then((result) => {
			if (!active || result.kind !== "done" || cell.read() !== item) return;
			previous.current = stamp;
			const row = result.value.drafts.find((row) => row.id === id);
			if (!row) return;
			if (row.revision > item.revision && cooperative) return reload(item, () => active);
			if (row.revision !== item.revision) return;
			const { state, shared, agentCreated, submission } = row;
			if (submission || state !== item.state || shared !== item.shared || agentCreated !== item.agentCreated)
				cell.set({ ...item, state, shared, agentCreated, submission });
		});
		return () => {
			active = false;
		};
	}, [stamp, cooperative, status?.sending, item, api, overlap, cell, id, reload]);
	function change(patch: Partial<Draft>) {
		cell.set((old) =>
			old && !old.closing && !old.sending && !old.submission
				? {
						...old,
						draft: { ...old.draft, ...patch },
						dirty: true,
						updated: false,
						error: undefined,
						sendError: undefined,
					}
				: old,
		);
	}
	async function write(sharing?: boolean) {
		// Typing is never blocked by an outstanding save. Only acknowledge the
		// snapshot we sent, and drain any newer edits before Back can leave.
		while (true) {
			const current = cell.read();
			if (!current || current.closing || current.submission) return false;
			const { draft, revision } = current;
			if (!current.dirty) {
				// Serialize sharing after the last edit and before any subsequent saves.
				if (sharing === undefined || !revision) return true;
				if (current.sending) return false;
				const shared = sharing;
				cell.set({ ...current, saving: true, shareError: undefined });
				const r = await overlap((ctx) => api.shareDraft({ id, revision, shared }, ctx));
				const latest = cell.read();
				if (!latest) return false;
				const shareError = r.kind === "failed" ? r.error : r.value.error;
				cell.set({ ...latest, saving: false, shared: shareError ? latest.shared : shared, shareError });
				if (!shareError) refresh();
				if (!latest.dirty) return !shareError;
				sharing = undefined;
				continue;
			}
			cell.set({ ...current, saving: true, error: undefined });
			const r = await overlap((ctx) => api.saveDraft({ id, revision, draft }, ctx));
			const latest = cell.read();
			if (!latest) return false;
			if (r.kind === "failed" || r.value.error) {
				const error = r.kind === "failed" ? r.error : r.value.error;
				cell.set({ ...latest, saving: false, error });
				failures.set((ids) => (ids.includes(id) ? ids : [...ids, id]));
				return false;
			}
			const dirty = latest.draft !== draft;
			const { state, shared, agentCreated } = r.value;
			cell.set({ ...latest, revision: r.value.revision, state, shared, agentCreated, dirty, saving: false });
			if (!dirty) clearError();
			refresh();
		}
	}
	function flush(sharing?: boolean) {
		const active = writes.get(cell);
		if (active) return active;
		const task = write(sharing).finally(() => writes.delete(cell));
		writes.set(cell, task);
		return task;
	}
	async function finish(action: "discard" | "copy") {
		const current = cell.read();
		if (current !== item || current.saving || current.closing || current.sending) return;
		if (current.submission && !(action === "discard" && current.submission === "unknown")) return;
		if (action === "copy" || current.revision) {
			// If a different window saved a newer revision, the person can
			// preserve both versions without ever overwriting that window.
			cell.set({ ...current, closing: action });
			const r =
				action === "copy"
					? await overlap((ctx) =>
							api.saveDraft({ id: crypto.randomUUID(), revision: 0, draft: current.draft }, ctx),
						)
					: await overlap((ctx) => api.discardDraft({ id, revision: current.revision }, ctx));
			const error = r.kind === "failed" ? r.error : r.value.error;
			if (error) {
				cell.set({ ...current, error });
				if (current.dirty) failures.set((ids) => (ids.includes(id) ? ids : [...ids, id]));
				return;
			}
			refresh();
		}
		remove();
	}
	function remove() {
		const open = views.get(cell);
		clearError();
		cell.remove();
		if (open) close();
	}
	async function submit(action: "send" | "retryFiling") {
		const filing = action === "retryFiling";
		const send = held.can.send;
		if (!send || cell.read() !== item || item.sending || item.closing) return;
		if (filing ? item.submission !== "accepted" : item.submission || !status?.sending) return;
		// Lock the reviewed snapshot across every view *before* joining a save.
		// A save may advance its revision; a remote reload may never supply it.
		cell.set({ ...item, sending: true, sendError: undefined });
		const result = await overlap(async (ctx) => {
			if (!filing && !(await flush())) return;
			const saved = cell.read();
			if (!saved?.revision || saved.dirty || saved.draft !== item.draft || !saved.sending) return;
			const args = { id, revision: saved.revision };
			return filing ? send.retryFiling(args, ctx) : send.sendDraft(args, ctx);
		});
		const current = cell.read();
		if (!current?.sending) return;
		const toast = slotOf(host, notice);
		// A lost RPC response isn't a rejection. Never retry submission, and
		// never downgrade a known acceptance on a filing failure.
		const response =
			result.kind === "done"
				? result.value
				: {
						outcome: "unknown" as const,
						error: "Connection lost. Reopen the draft to check its status.",
					};
		if (!response) {
			cell.set({ ...current, sending: false, sendError: "Check the saved draft before sending." });
			return;
		}
		const { outcome, error } = response;
		refresh();
		if (outcome === "filed") {
			toast.set({ text: filing ? "Filing complete." : "Message accepted by mail server." });
			remove();
			return;
		}
		const submission = filing ? "accepted" : outcome === "rejected" ? undefined : outcome;
		const sendError = submission ? error : error || "Check the draft before trying again.";
		cell.set({ ...current, sending: false, submission, sendError });
		if (!views.get(cell)) {
			toast.set({
				text:
					submission === "accepted"
						? "Accepted by mail server. Check Drafts for filing status."
						: submission
							? "Delivery status unknown. Check Sent before sending again."
							: "Not sent. Check Drafts.",
			});
			cell.remove();
		}
	}
	const save = useRef(flush);
	useLayoutEffect(() => {
		save.current = flush;
	});
	useEffect(() => {
		if (!item.dirty || item.error || item.saving || item.closing) return;
		const timer = setTimeout(() => void save.current(), 2000);
		return () => clearTimeout(timer);
	}, [item]);
	// The host's tab × unmounts the pane directly. Start the final call while
	// still holding the mailbox; useAction keeps it held until the reply arrives.
	useLayoutEffect(() => {
		views.set(cell, (views.get(cell) ?? 0) + 1);
		return () => {
			const remaining = (views.get(cell) ?? 1) - 1;
			views.set(cell, remaining);
			if (remaining) return;
			const current = cell.read();
			if (!current || current.closing || current.sending) return;
			if (current.error && !current.submission) return;
			const saved = current.submission ? Promise.resolve(true) : save.current();
			void saved.then((ok) => {
				const last = cell.read();
				if (ok && !views.get(cell) && last?.revision && !last.dirty && !last.sending) cell.remove();
			});
		};
	}, [cell]);
	useEffect(() => {
		if (!item.dirty || item.error) return;
		// Also checkpoint a minute of uninterrupted typing.
		const timer = setTimeout(() => void save.current(), 60000);
		function hidden() {
			if (document.hidden) void save.current();
		}
		document.addEventListener("visibilitychange", hidden);
		return () => {
			clearTimeout(timer);
			document.removeEventListener("visibilitychange", hidden);
		};
	}, [item.dirty, item.error]);
	return (
		<Composer
			held={held}
			item={item}
			status={status}
			pollError={pollError}
			change={change}
			save={() => void flush()}
			send={() => void submit("send")}
			retryFiling={() => void submit("retryFiling")}
			share={() => void flush(!item.shared)}
			reload={() => void reload(item)}
			discard={() => void finish("discard")}
			copy={() => void finish("copy")}
			back={() => {
				if (item.submission) return close();
				void flush().then((ok) => {
					if (ok && !cell.read()?.dirty && !cell.read()?.sending) {
						if (!cell.read()?.revision) cell.remove();
						close();
					}
				});
			}}
		/>
	);
}
