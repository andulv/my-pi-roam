import { bool, int, type ThingId } from "@earendil-works/pi-roam/v1";
import {
	ChevronRightIcon,
	FolderIcon,
	KeepIcon,
	Popover,
	plugin,
	usePageSlot,
	usePopup,
} from "@earendil-works/pi-roam/v1/web";
import { type KeyboardEvent, type ReactNode, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import type { Folder } from "./contract.ts";
import { type FolderActions, FolderMenu } from "./folder-actions.tsx";
import { protectedFolder } from "./folder-rules.ts";
import { useDivider } from "./layout.tsx";
import s from "./mail.module.css";
import type { MailDrag } from "./mail-drag.ts";

// null is the local Drafts view, not an IMAP name (even the empty string means All mail).
export type FolderChoice = string | null;
type Folders = {
	actions: FolderActions;
	drag: MailDrag;
	folders: Folder[];
	folder: FolderChoice | undefined;
	virtualDraftCount: number;
	choose: (name: FolderChoice) => void;
	newFolder?: ReactNode;
};
function folderRows(folders: Folder[], expanded: readonly string[], virtualDraftCount: number) {
	const names = new Set(folders.map((f) => f.name));
	const children = new Map<string, Folder[]>();
	for (const f of folders) {
		// Some servers omit non-selectable ancestors. Keep the missing part of the path visible.
		let parent = "";
		for (let slash = f.name.lastIndexOf("/"); slash > 0; slash = f.name.lastIndexOf("/", slash - 1)) {
			const prefix = f.name.slice(0, slash);
			if (names.has(prefix)) {
				parent = prefix;
				break;
			}
		}
		const siblings = children.get(parent);
		if (siblings) siblings.push(f);
		else children.set(parent, [f]);
	}
	const rows = [
		{
			folder: { name: "" as FolderChoice, unread: 0, total: 0 },
			text: "All mail",
			depth: 0,
			parent: "",
			branch: false,
			folded: false,
		},
	];
	if (virtualDraftCount)
		rows.push({
			...rows[0],
			folder: { name: null, unread: 0, total: virtualDraftCount },
			text: names.has("Drafts") ? "Drafts on Pi" : "Drafts",
		});
	function visit(parent: string, depth: number) {
		for (const f of children.get(parent) ?? []) {
			const branch = children.has(f.name);
			const folded = branch && !expanded.includes(f.name);
			rows.push({
				folder: f,
				text: parent ? f.name.slice(parent.length + 1) : f.name,
				depth,
				parent,
				branch,
				folded,
			});
			if (branch && !folded) visit(f.name, depth + 1);
		}
	}
	visit("", 0);
	return { rows, branches: [...children.keys()].filter(Boolean) };
}
export function FolderList({
	actions,
	folders,
	folder,
	virtualDraftCount,
	choose,
	newFolder,
	drag,
	id,
	commit = choose,
}: Folders & { id?: string; commit?: (name: FolderChoice) => void }) {
	const { expanded, expand, drag: folderDrag } = actions;
	const { rows, branches } = folderRows(folders, expanded, virtualDraftCount);
	const canFold = rows.some((row) => row.branch && !row.folded);
	const foldLabel = canFold ? "Collapse all folders" : "Expand all folders";
	const buttons = useRef(new Map<FolderChoice, HTMLButtonElement>());

	const hiddenBy = rows.find((r) => r.folded && folder?.startsWith(`${r.folder.name}/`));
	const current = hiddenBy?.folder.name ?? folder;
	const tabStop = rows.some((r) => r.folder.name === current) ? current : "";
	function toggle(name: string) {
		expand((old) => (old.includes(name) ? old.filter((item) => item !== name) : [...old, name]));
	}
	// A collapsed current folder is a useful hover target too: one of its
	// children can take the drop even though the folder itself cannot.
	const over = drag.over ?? folderDrag.over;
	const hoveringBranch = rows.some((r) => r.folder.name === over && r.folded);
	useEffect(() => {
		if (!over || !hoveringBranch || folderDrag.value === over) return;
		const timer = setTimeout(() => expand((old) => (old.includes(over) ? old : [...old, over])), 600);
		return () => clearTimeout(timer);
	}, [over, hoveringBranch, expand, folderDrag.value]);
	function keyDown(e: KeyboardEvent, i: number) {
		if (e.altKey || e.metaKey || e.ctrlKey) return;
		const {
			branch,
			folded,
			parent,
			folder: { name },
		} = rows[i];
		let next: FolderChoice | undefined;
		switch (e.key) {
			case "ArrowUp":
				next = rows[i - 1]?.folder.name;
				break;
			case "ArrowDown":
				next = rows[i + 1]?.folder.name;
				break;
			case "Home":
				next = "";
				break;
			case "End":
				next = rows.at(-1)?.folder.name;
				break;
			case "ArrowRight":
				if (folded && name) toggle(name);
				else if (branch) next = rows[i + 1].folder.name;
				break;
			case "ArrowLeft":
				if (branch && !folded && name) toggle(name);
				else if (parent) next = parent;
				break;
			default:
				return;
		}
		e.preventDefault();
		e.stopPropagation();
		// Folder selection follows arrow navigation, including when a mouse
		// disclosure click left focus on an unselected parent.
		const active = next === undefined ? name : next;
		if (active !== folder) choose(active);
		buttons.current.get(active)?.focus();
	}
	return (
		<nav id={id} aria-label="Folders" className={s.folders}>
			{(newFolder || branches.length > 1) && (
				<div className={s.folderHeader}>
					{newFolder ?? <strong>Folders</strong>}
					{branches.length > 1 && (
						<button
							type="button"
							className={s.foldAll}
							title={foldLabel}
							aria-label={foldLabel}
							onClick={() => expand(canFold ? [] : branches)}
						>
							<svg
								viewBox="0 0 18 18"
								width="16"
								height="16"
								fill="none"
								stroke="currentColor"
								strokeWidth="1.6"
								strokeLinecap="round"
								strokeLinejoin="round"
								aria-hidden="true"
							>
								<path d={canFold ? "M5 3l4 4 4-4M5 15l4-4 4 4" : "M5 7l4-4 4 4M5 11l4 4 4-4"} />
							</svg>
						</button>
					)}
				</div>
			)}
			{rows.map((row, i) => {
				const { folder: f, text, depth, branch, folded } = row;
				const local = f.name === null;
				const label = local
					? `Drafts · ${f.total} saved on Pi`
					: f.name
						? `${f.name} · ${f.unread} unread · ${f.total} total`
						: "All mail";
				const disclosure = `${folded ? "Expand" : "Collapse"} ${f.name}`;
				const movable = folderDrag.enabled && f.name !== null && !protectedFolder(f.name, actions.trash);
				const item = (
					<div
						key={f.name === null ? "virtual" : `folder:${f.name}`}
						className={s.folderRow}
						data-current={f.name === folder}
						data-ancestor={row === hiddenBy}
						style={depth ? { paddingInlineStart: `min(${depth * 16}px, 35%)` } : undefined}
						{...(f.name !== null && drag.target(f.name))}
						{...(f.name !== null && actions.drop(f.name))}
					>
						{branch && (
							<button
								type="button"
								className={s.disclosure}
								title={disclosure}
								aria-label={disclosure}
								aria-expanded={!folded}
								tabIndex={-1}
								onClick={() => {
									if (f.name) toggle(f.name);
									buttons.current.get(f.name)?.focus({ preventScroll: true });
								}}
							>
								<ChevronRightIcon />
							</button>
						)}
						<button
							ref={(el) => {
								if (el) buttons.current.set(f.name, el);
								else buttons.current.delete(f.name);
							}}
							type="button"
							className={s.folderName}
							tabIndex={tabStop === f.name ? 0 : -1}
							aria-pressed={folder === f.name}
							aria-description={
								branch
									? `${folded ? "Collapsed" : "Expanded"}. Use left and right arrows to fold and unfold.`
									: undefined
							}
							draggable={movable}
							onDragStart={(e) => {
								if (movable && f.name) folderDrag.start(e, f.name, `Move ${text}`);
								else e.preventDefault();
							}}
							onDragEnd={folderDrag.end}
							onKeyDown={(e) => keyDown(e, i)}
							onClick={() => commit(f.name)}
							aria-label={label}
							title={label}
						>
							<span>{f.name === "" && folderDrag.value ? "Mailbox root" : text}</span>
							{local && <span className={s.folderCounts}>{f.total} on Pi</span>}
							{f.name && (
								<span className={s.folderCounts}>
									{f.unread > 0 && (
										<>
											<b>{f.unread}</b> / 
										</>
									)}
									{f.total}
								</span>
							)}
						</button>
					</div>
				);
				return f.name ? (
					<FolderMenu key={f.name} name={f.name} actions={actions}>
						{item}
					</FolderMenu>
				) : (
					item
				);
			})}
		</nav>
	);
}
// A narrow pane temporarily uses the overlay without changing the wide-pane preference.
const dockFolders = plugin("catherder.imap-mailboxes").pageSlot("dock-folders", {
	initial: true,
	stored: { version: 1, schema: bool() },
});
const sidebarWidth = plugin("catherder.imap-mailboxes").pageSlot("folder-width", {
	initial: 0,
	stored: { version: 1, schema: int({ min: 0, max: 380 }) },
});
export function useFolderSidebar(thing: ThingId) {
	const ref = useRef<HTMLDivElement>(null);
	const [width, measure] = useState(0);
	const wide = width > 720;
	const id = useId();
	const [saved, save] = usePageSlot(sidebarWidth, thing);
	const { actual, divider, dragging } = useDivider({
		label: "Resize folder sidebar",
		controls: id,
		min: 132,
		max: Math.max(132, Math.min(380, width - 511)),
		preferred: saved || Math.min(228, Math.max(156, width * 0.21)),
		save: (px) => save(Math.round(px)),
		reset: () => save(0),
	});
	const [pinned, pin] = usePageSlot(dockFolders, thing);
	useLayoutEffect(() => {
		const observer = new ResizeObserver(([entry]) => measure(entry.contentRect.width));
		observer.observe(ref.current!);
		return () => observer.disconnect();
	}, []);
	const docked = wide && pinned;
	const style = docked ? { gridTemplateColumns: `${actual}px 1px minmax(0, 1fr)` } : undefined;
	return { ref, wide, docked, pin, id, style, divider, dragging };
}
export function FolderControls({ sidebar, ...list }: Folders & { sidebar: ReturnType<typeof useFolderSidebar> }) {
	const popup = usePopup();
	const current = list.folder === null ? "Drafts" : list.folder || "All mail";
	const panel = useRef<HTMLDivElement>(null);
	const dragging = !!list.drag.ids;
	const openedForDrop = useRef(false);
	useEffect(() => {
		if (!dragging && openedForDrop.current) {
			openedForDrop.current = false;
			popup.onOpenChange(false);
		}
	}, [popup, dragging]);
	const { wide, docked, pin } = sidebar;
	const toggle = docked ? "Unpin folder sidebar" : "Pin folder sidebar";
	return (
		<div className={s.folderControls}>
			<Popover.Root popup={popup}>
				<Popover.Trigger
					render={
						<button
							className={s.folderButton}
							data-dragging={dragging && !docked}
							onDragEnter={() => {
								if (dragging && !popup.open) {
									openedForDrop.current = true;
									popup.onOpenChange(true);
								}
							}}
							type="button"
							title={`Folders · ${current}`}
							aria-label={`Folders · ${current}`}
						>
							<FolderIcon />
							<span>{current}</span>
						</button>
					}
				/>
				<Popover.Portal>
					<Popover.Positioner align="start" sideOffset={4}>
						<Popover.Popup
							ref={panel}
							initialFocus={
								dragging
									? false
									: () =>
											panel.current?.querySelector<HTMLButtonElement>(`button.${s.folderName}[tabindex="0"]`)
							}
							className={s.folderPopup}
							aria-label="Mail folders"
						>
							<FolderList
								{...list}
								commit={(name) => {
									popup.onOpenChange(false);
									list.choose(name);
								}}
							/>
						</Popover.Popup>
					</Popover.Positioner>
				</Popover.Portal>
			</Popover.Root>
			{wide && (
				<button
					type="button"
					className={s.pin}
					title={toggle}
					aria-label={toggle}
					aria-pressed={docked}
					onClick={() => {
						popup.onOpenChange(false);
						pin(!docked);
					}}
				>
					<KeepIcon />
				</button>
			)}
		</div>
	);
}
