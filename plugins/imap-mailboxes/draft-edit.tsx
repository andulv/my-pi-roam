import { nullable, obj, type Static, type ThingId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { plugin, type SlotHandle, slotOf, useAction, useHost, usePageSlot } from "@earendil-works/pi-roam/v1/web";
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { Composer } from "./composer.tsx";
import { type Draft, type DraftState, MailboxId, type Status } from "./contract.ts";
import s from "./mail.module.css";
import type { Held } from "./web.tsx";

const mail = plugin("catherder.imap-mailboxes");
// One status poll per open mailbox, even when only compose tabs remain.
// A manual refresh from any view supersedes older status requests.
const mailbox = mail.pageSlot<{ views: string[]; status?: Status; pollError?: string }>("mailbox-status", {
	initial: { views: [] },
});
const requests = new WeakMap<object, number>();
export function useMailboxStatus(held: Held, thing: ThingId) {
	const read = held.can.read;
	const { overlap } = useAction(held);
	const id = useId();
	const key = slotOf(useHost(), mailbox, thing);
	const [{ views, status, pollError }, set] = usePageSlot(mailbox, thing);
	useLayoutEffect(() => {
		if (!read) return;
		set((old) => ({ ...old, views: [...old.views, id] }));
		return () =>
			set((old) => {
				const views = old.views.filter((view) => view !== id);
				return views.length ? { ...old, views } : mailbox.initial;
			});
	}, [read, id, set]);
	const poll = useCallback(async () => {
		if (!read) return;
		const sequence = (requests.get(key) ?? 0) + 1;
		requests.set(key, sequence);
		const r = await overlap((ctx) => read.status({}, ctx));
		if (sequence !== requests.get(key)) return;
		set((old) => {
			if (!old.views.includes(id)) return old;
			if (r.kind === "failed")
				return { ...old, pollError: "Could not update mailbox status. Retrying automatically." };
			const { organizing = false, trashFolder = "", changes = [], revision = 0 } = r.value;
			return { views: old.views, status: { ...r.value, organizing, trashFolder, changes, revision } };
		});
	}, [id, read, overlap, key, set]);
	const syncing = !!status?.phase && status.phase !== "Updating";
	const idle = status?.agentDrafts ? 3000 : 15000;
	const pollInterval = status?.syncSoon || (syncing && status.changes.length) ? 600 : status?.phase ? 1800 : idle;
	const primary = views[0] === id;
	useEffect(() => {
		if (!primary) return;
		void poll();
		let running = false;
		const timer = setInterval(async () => {
			if (running) return;
			running = true;
			try {
				await poll();
			} finally {
				running = false;
			}
		}, pollInterval);
		return () => clearInterval(timer);
	}, [primary, poll, pollInterval]);
	return { status, syncing, poll, pollError };
}

// A failed attempt can change draft state even if the last successful sync didn't move.
export function syncStamp(status: Status) {
	return JSON.stringify([status.last, status.attempt, status.error, status.draftFolder]);
}

// Local draft changes invalidate only draft listings, not folders or mail search.
export function draftStamp(status: Status) {
	return JSON.stringify([syncStamp(status), status.agentDrafts, status.draftVersion]);
}

const Account = obj({ workspace: WorkspaceId, thing: MailboxId });
export type Account = Static<typeof Account>;
// The UUID in a pane route is the draft ID. Only the account needed to
// reopen that draft after a reload goes into browser storage, never the text.
export const reference = mail.pageSlot<Account | null>("draft-account", {
	initial: null,
	stored: { version: 1, schema: nullable(Account) },
});
export type Copy = Account & {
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
	error?: string;
};
export const copies = mail.pageSlot<Copy | undefined>("compose-preview", { initial: undefined });
export const changes = mail.pageSlot<number>("draft-changes", { initial: 0 });
export const failed = mail.pageSlot<string[]>("unsaved-drafts", { initial: [] });

// The page can outlive the editor: keep the reload warning through a tab's
// final write and until any failed write is recovered or explicitly discarded.
const pending = mail.pageSlot<string[]>("dirty-drafts", { initial: [] });
export function DraftGuard() {
	const [ids] = usePageSlot(pending);
	useEffect(() => {
		if (!ids.length) return;
		function warn(e: BeforeUnloadEvent) {
			e.preventDefault();
			e.returnValue = true;
		}
		window.addEventListener("beforeunload", warn);
		return () => window.removeEventListener("beforeunload", warn);
	}, [ids.length]);
	return null;
}

// A reader and an open pane may refer to the same draft. One write at a time
// per page and UUID. Across pages the server checks the expected revision.
const writes = new WeakMap<SlotHandle<Copy | undefined>, Promise<boolean>>();
const views = new WeakMap<SlotHandle<Copy | undefined>, number>();

type Props = Account & { id: string; held: Held; back?: (() => void) | undefined; close: () => void };
export function DraftEditor(props: Props) {
	const [item, set] = usePageSlot(copies, props.id);
	const { held, id, workspace, thing, back } = props;
	const api = held.can.compose!;
	const { overlap } = useAction(held);
	const [error, fail] = useState("");
	// A hot update can find a still-open Phase 1 preview in the page slot.
	useLayoutEffect(() => {
		if (!item || item.revision !== undefined) return;
		const { dirty, ...draft } = item.draft as Draft & { dirty?: boolean };
		set({ ...item, draft, dirty, revision: 0 });
	}, [item, set]);
	const loaded = !!item;
	useEffect(() => {
		if (loaded || error) return;
		let active = true;
		void overlap((ctx) => api.loadDraft({ id }, ctx)).then((r) => {
			if (!active) return;
			if (r.kind === "failed") return fail(r.error);
			const { draft, error, revision, state, shared, agentCreated } = r.value;
			if (error || !draft) return fail(error || "Draft not found.");
			set((old) => old ?? { workspace, thing, draft, revision, state, shared, agentCreated });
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
						{back && (
							<button type="button" onClick={back}>
								Back to mail
							</button>
						)}
					</>
				) : (
					"Opening draft…"
				)}
			</div>
		);
	if (item.thing !== thing || item.workspace !== workspace) return <p className={s.hint}>Draft unavailable.</p>;
	return <Editing {...props} item={item} />;
}

function Editing({ id, held, item, workspace, thing, back, close }: Props & { item: Copy }) {
	const host = useHost();
	const { overlap } = useAction(held);
	const api = held.can.compose!;
	const cell = slotOf(host, copies, id);
	const { status, pollError } = useMailboxStatus(held, thing);
	const ref = slotOf(host, reference, id);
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
			const r = await overlap((ctx) => api.loadDraft({ id }, ctx));
			// Even an explicitly confirmed reload must not discard typing since the click.
			if (!active() || cell.read() !== current) return;
			if (r.kind === "failed") return cell.set({ ...current, error: r.error });
			const { draft, error, revision, state, shared, agentCreated } = r.value;
			if (error || !draft) return cell.set({ ...current, error: error || "Draft not found." });
			cell.set({
				workspace,
				thing,
				draft,
				revision,
				state,
				shared,
				agentCreated,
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
		if (!cooperative && (!item.state || item.state === "conflict")) return;
		let active = true;
		void overlap((ctx) => api.listDrafts({}, ctx)).then((result) => {
			if (!active || result.kind !== "done" || cell.read() !== item) return;
			previous.current = stamp;
			const row = result.value.drafts.find((row) => row.id === id);
			if (!row) return;
			if (row.revision > item.revision && cooperative) return reload(item, () => active);
			if (row.revision !== item.revision) return;
			const { state, shared, agentCreated } = row;
			if (state !== item.state || shared !== item.shared || agentCreated !== item.agentCreated)
				cell.set({ ...item, state, shared, agentCreated });
		});
		return () => {
			active = false;
		};
	}, [stamp, cooperative, item, api, overlap, cell, id, reload]);
	function change(patch: Partial<Draft>) {
		cell.set((old) =>
			old && !old.closing
				? { ...old, draft: { ...old.draft, ...patch }, dirty: true, updated: false, error: undefined }
				: old,
		);
	}
	async function write(sharing?: boolean) {
		// Typing is never blocked by an outstanding save. Only acknowledge the
		// snapshot we sent, and drain any newer edits before Back can leave.
		while (true) {
			const current = cell.read();
			if (!current || current.closing) return false;
			const { draft, revision } = current;
			if (!current.dirty) {
				// Serialize sharing after the last edit and before any subsequent saves.
				if (sharing === undefined || !revision) return true;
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
			if (!revision) ref.set({ workspace, thing });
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
		if (!current || current.saving || current.closing) return;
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
		clearError();
		ref.remove();
		cell.remove();
		close();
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
			if (!current || current.closing || current.error) return;
			void save.current().then((ok) => {
				const last = cell.read();
				if (ok && !views.get(cell) && last?.revision && !last.dirty && ref.read()) cell.remove();
			});
		};
	}, [cell, ref]);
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
			share={() => void flush(!item.shared)}
			reload={() => void reload(item)}
			discard={() => void finish("discard")}
			copy={() => void finish("copy")}
			back={
				back
					? () => {
							void flush().then((ok) => {
								if (ok && !cell.read()?.dirty) {
									if (!cell.read()?.revision) cell.remove();
									back();
								}
							});
						}
					: undefined
			}
		/>
	);
}
