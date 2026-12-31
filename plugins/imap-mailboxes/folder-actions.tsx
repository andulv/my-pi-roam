import { Modal } from "@earendil-works/elanor-react";
import { arr, str, type ThingId } from "@earendil-works/pi-roam/v1";
import { ContextMenu, plugin, useAction, usePageSlot, usePopup } from "@earendil-works/pi-roam/v1/web";
import { CommandScopeProvider, useOverlayCommandScope } from "@earendil-works/pi-roam/v1/web/kit";
import { type ReactElement, useRef, useState } from "react";
import type { Folder, Status } from "./contract.ts";
import { destination, inside, moveProblem, protectedFolder } from "./folder-rules.ts";
import s from "./mail.module.css";
import { useTransfer } from "./mail-drag.ts";
import type { Held } from "./web.tsx";

const expandedFolders = plugin("catherder.imap-mailboxes").pageSlot<readonly string[]>("expanded-folders", {
	initial: [],
	stored: { version: 1, schema: arr(str()) },
});
type Mode = "create" | "move" | "delete" | "info";
type Dialog = { mode: Mode; name: string; parent?: string };
export type FolderActions = ReturnType<typeof useFolderActions>;
export function useFolderActions({
	held,
	status,
	thing,
	folders,
	poll,
	relocated,
}: {
	held: Held;
	status: Status;
	thing: ThingId;
	folders: Folder[];
	poll: () => Promise<void>;
	relocated: (from: string, to: string) => void;
}) {
	const [expanded, expand] = usePageSlot(expandedFolders, thing);
	const [dialog, show] = useState<Dialog>();
	const action = useAction(held);
	const [error, fail] = useState("");
	const editable = !!(held.can.organize && status.organizing);
	const busy = action.pending || !!status.phase;
	const blocked = busy || !!status.changes.length || !!status.error;
	const trash = status.trashFolder;
	const names = folders.map((f) => f.name);
	const drag = useTransfer<string>("folder", editable && !blocked && folders);
	function open(input?: Dialog) {
		fail("");
		show(input);
	}
	function reveal(path: string, from?: string) {
		const parts = path.split("/");
		expand((old) => [
			...new Set([
				...old.map((n) => (from && inside(n, from) ? path + n.slice(from.length) : n)),
				...parts.slice(1).map((_, i) => parts.slice(0, i + 1).join("/")),
			]),
		]);
	}
	async function move(from: string, parent: string) {
		if (!editable || blocked || moveProblem(from, parent, trash, names)) return;
		fail("");
		const r = await action.run((ctx) => held.can.organize!.move_folder({ from, parent }, ctx));
		if (r.kind === "done" && r.value.to) {
			reveal(r.value.to, from);
			relocated(from, r.value.to);
			show(undefined);
		}
		if (r.kind === "done") fail(r.value.error);
		else if (r.kind === "failed") fail(r.error);
		await poll();
	}
	async function create(name: string) {
		if (!editable || busy) return;
		fail("");
		const r = await action.run((ctx) => held.can.organize!.create_folder({ folder: name }, ctx));
		if (r.kind === "done") {
			if (r.value.changed) {
				reveal(name);
				show(undefined);
			}
			fail(r.value.error || r.value.failed[0]?.error || "");
		} else if (r.kind === "failed") fail(r.error);
		await poll();
	}
	function problem(from: string, parent: string) {
		return moveProblem(from, parent, trash, names);
	}
	function drop(parent: string) {
		const valid = !!drag.value && !problem(drag.value, parent);
		return drag.target(parent, valid, (from) => {
			if (trash && inside(parent, trash)) open({ mode: "delete", name: from, parent });
			else void move(from, parent);
		});
	}
	const hint = drag.value
		? drag.over === undefined
			? "Drop on a folder or Mailbox root"
			: problem(drag.value, drag.over) || `Move to ${drag.over || "Mailbox root"}`
		: "";
	return {
		editable,
		blocked,
		busy,
		trash,
		names,
		folders,
		dialog,
		open,
		create,
		move,
		problem,
		drag,
		drop,
		hint,
		expanded,
		expand,
		error,
		fail,
		reveal,
		pending: action.pending,
	};
}

export function FolderMenu({
	name,
	actions: a,
	children,
}: {
	name: string;
	actions: FolderActions;
	children: ReactElement;
}) {
	const popup = usePopup();
	const canMove = a.editable && !protectedFolder(name, a.trash);
	const trashReason = !a.trash ? "Trash not configured" : inside(name, a.trash) ? "Already in Trash" : "";
	return (
		<ContextMenu.Root popup={popup}>
			<ContextMenu.Trigger render={children} />
			<ContextMenu.Portal>
				<ContextMenu.Positioner>
					<ContextMenu.Popup aria-label="Folder actions">
						{a.editable && (
							<ContextMenu.Item disabled={a.busy} onClick={() => a.open({ mode: "create", name })}>
								New subfolder…
							</ContextMenu.Item>
						)}
						{canMove && (
							<ContextMenu.Item onClick={() => a.open({ mode: "move", name })}>Move folder…</ContextMenu.Item>
						)}
						<ContextMenu.Item onClick={() => a.open({ mode: "info", name })}>Folder properties</ContextMenu.Item>
						{canMove && (
							<ContextMenu.Item
								disabled={!!trashReason}
								onClick={() => a.open({ mode: "delete", name, parent: a.trash })}
							>
								{trashReason || "Delete folder…"}
							</ContextMenu.Item>
						)}
					</ContextMenu.Popup>
				</ContextMenu.Positioner>
			</ContextMenu.Portal>
		</ContextMenu.Root>
	);
}

export function FolderDialog({
	actions: a,
	dialog: { name, mode, parent },
}: {
	actions: FolderActions;
	dialog: Dialog;
}) {
	const scope = useOverlayCommandScope();
	const close = useRef<HTMLButtonElement>(null);
	const input = useRef<HTMLInputElement>(null);
	const [value, set] = useState(parent ?? "");
	const f = a.folders.find((item) => item.name === name);
	const title = { create: "New subfolder", move: "Move folder", delete: "Delete folder?", info: "Folder properties" }[
		mode
	];
	const confirm = { create: "Create", move: "Move", delete: "Move to Trash", info: "" }[mode];
	const creating = mode === "create",
		info = mode === "info";
	const deletion = mode === "delete";
	const unavailable = deletion && (!a.trash || !inside(value, a.trash));
	const disabled =
		!a.editable || (creating ? !value.trim() || a.busy : unavailable || a.blocked || !!a.problem(name, value));
	const cancel = () => {
		if (!a.pending) a.open();
	};
	return (
		<Modal.Root
			open
			onOpenChange={(next) => {
				if (!next) cancel();
			}}
		>
			<Modal.Portal>
				<Modal.Backdrop />
				<Modal.Viewport>
					<Modal.Popup ref={scope.ref} className={s.folderDialog} initialFocus={creating ? input : close}>
						<CommandScopeProvider scope={scope}>
							<Modal.Title>{title}</Modal.Title>
							<form
								onSubmit={(e) => {
									e.preventDefault();
									if (disabled || info) return;
									if (creating) void a.create(`${name}/${value.trim()}`);
									else if (!deletion && a.trash && inside(value, a.trash))
										a.open({ mode: "delete", name, parent: value });
									else void a.move(name, value);
								}}
							>
								<strong>{name}</strong>
								{info ? (
									<dl>
										{[
											["Messages", f?.total],
											["Unread", f?.unread],
											["Subfolders", a.names.filter((n) => n.startsWith(`${name}/`)).length],
										].map(([key, v]) => (
											<div key={key}>
												<dt>{key}</dt>
												<dd>{v}</dd>
											</div>
										))}
									</dl>
								) : creating ? (
									<label>
										Subfolder name
										<input
											ref={input}
											required
											maxLength={Math.max(1, 1023 - name.length)}
											value={value}
											onChange={(e) => set(e.target.value)}
										/>
									</label>
								) : (
									<>
										{deletion ? (
											<p>
												Move this folder, its messages and subfolders to <b>{value}</b>? Your provider’s
												Trash retention rules apply.
											</p>
										) : (
											<label>
												New parent
												<select value={value} onChange={(e) => set(e.target.value)}>
													{["", ...a.names]
														.filter((n) => !inside(n, name))
														.map((n) => (
															<option key={n} value={n}>
																{n || "Mailbox root"}
															</option>
														))}
												</select>
											</label>
										)}
										<small>
											{a.blocked && !a.pending
												? "Finish syncing before moving folders."
												: a.problem(name, value) || `On the mail server: ${destination(name, value)}`}
										</small>
									</>
								)}
								{a.error && (
									<div role="alert" className={s.failure}>
										{a.error}
									</div>
								)}
								<footer>
									<button ref={close} type="button" disabled={a.pending} onClick={cancel}>
										{info ? "Close" : "Cancel"}
									</button>
									{!info && (
										<button type="submit" disabled={disabled}>
											{a.pending ? "Working…" : confirm}
										</button>
									)}
								</footer>
							</form>
						</CommandScopeProvider>
					</Modal.Popup>
				</Modal.Viewport>
			</Modal.Portal>
		</Modal.Root>
	);
}
