import { bool, int, type ThingId } from "@earendil-works/pi-roam/v1";
import {
	DescriptionIcon,
	FolderIcon,
	KeepIcon,
	MenuIcon,
	Popover,
	plugin,
	usePageSlot,
	usePopup,
	ViewColumn2Icon,
} from "@earendil-works/pi-roam/v1/web";
import { type PointerEvent, type ReactNode, useId, useLayoutEffect, useRef, useState } from "react";
import type { Folder } from "./contract.ts";
import s from "./mail.module.css";

export type Layout = "list" | "split" | "reader";
const views = [
	["list", "List only", MenuIcon],
	["split", "Split view", ViewColumn2Icon],
	["reader", "Reader only", DescriptionIcon],
] as const;
export function LayoutButtons({
	layout,
	change,
	selected,
}: {
	layout: Layout;
	change: (layout: Layout) => void;
	selected: boolean;
}) {
	return (
		<fieldset className={s.views} aria-label="Mail layout">
			{views.map(([value, label, Icon]) => (
				<button
					key={value}
					type="button"
					className={s.icon}
					title={label}
					aria-label={label}
					aria-pressed={layout === value}
					disabled={value === "reader" && !selected}
					onClick={() => change(value)}
				>
					<Icon />
				</button>
			))}
		</fieldset>
	);
}

type Folders = { folders: Folder[]; folder: string | undefined; choose: (name: string) => void };
export function FolderList({ folders, folder, choose }: Folders) {
	return (
		<nav aria-label="Folders" className={s.folders}>
			{[{ name: "", unread: 0, total: 0 }, ...folders].map((f) => (
				<button
					key={f.name}
					type="button"
					aria-pressed={folder === f.name}
					onClick={() => choose(f.name)}
					title={f.name ? `${f.name} · ${f.total} messages` : ""}
				>
					<span>{f.name || "All mail"}</span>
					{f.unread > 0 && <b>{f.unread}</b>}
				</button>
			))}
		</nav>
	);
}
// A narrow pane temporarily uses the overlay without changing the wide-pane preference.
const dockFolders = plugin("catherder.imap-mailboxes").pageSlot("dock-folders", {
	initial: true,
	stored: { version: 1, schema: bool() },
});
export function useFolderSidebar(thing: ThingId) {
	const ref = useRef<HTMLDivElement>(null);
	const [wide, setWide] = useState(false);
	const [pinned, pin] = usePageSlot(dockFolders, thing);
	useLayoutEffect(() => {
		const observer = new ResizeObserver(([entry]) => setWide(entry.contentRect.width > 950));
		observer.observe(ref.current!);
		return () => observer.disconnect();
	}, []);
	return { ref, wide, docked: wide && pinned, pin };
}
export function FolderPopup({
	folders,
	folder,
	choose,
	sidebar,
}: Folders & { sidebar: ReturnType<typeof useFolderSidebar> }) {
	const popup = usePopup();
	const current = folder || "All mail";
	const { wide, docked, pin } = sidebar;
	const { open, onOpenChange } = popup;
	useLayoutEffect(() => {
		if (docked && open) onOpenChange(false);
	}, [docked, open, onOpenChange]);
	return (
		<Popover.Root popup={popup}>
			<Popover.Trigger
				onClick={() => {
					if (docked) pin(false);
				}}
				render={
					<button
						className={s.folderButton}
						type="button"
						title={docked ? `Use folder overlay · ${current}` : `Folders · ${current}`}
						data-docked={docked}
						aria-label={`Folders · ${current}`}
					>
						<FolderIcon />
						<span>{current}</span>
					</button>
				}
			/>
			<Popover.Portal>
				<Popover.Positioner align="start" sideOffset={4}>
					<Popover.Popup className={s.folderPopup} aria-label="Mail folders">
						{wide && (
							<button
								type="button"
								className={s.pinFolders}
								onClick={() => {
									onOpenChange(false);
									pin(true);
								}}
							>
								<KeepIcon />
								Pin folders to sidebar
							</button>
						)}
						<FolderList
							folders={folders}
							folder={folder}
							choose={(name) => {
								popup.onOpenChange(false);
								choose(name);
							}}
						/>
					</Popover.Popup>
				</Popover.Positioner>
			</Popover.Portal>
		</Popover.Root>
	);
}

// Store the two proportions separately, not the selected message or temporary focus mode.
const ratio = plugin("catherder.imap-mailboxes").pageSlot("list-share", {
	initial: 0,
	stored: { version: 1, schema: int({ min: 0, max: 1000 }) },
});
export function MailSplit({
	thing,
	layout,
	selected,
	list,
	reader,
}: {
	thing: ThingId;
	layout: Layout;
	selected: boolean;
	list: ReactNode;
	reader: ReactNode;
}) {
	const ref = useRef<HTMLDivElement>(null);
	const listId = useId();
	const [{ width, height }, measure] = useState({ width: 0, height: 0 });
	useLayoutEffect(() => {
		const node = ref.current!;
		const observer = new ResizeObserver(([entry]) =>
			measure({ width: entry.contentRect.width, height: entry.contentRect.height }),
		);
		observer.observe(node);
		return () => observer.disconnect();
	}, []);
	const stacked = width > 0 && width < 510;
	const [saved, save] = usePageSlot(ratio, `${thing}:${stacked ? "rows" : "columns"}`);
	const [drag, setDrag] = useState<number>();
	const grab = useRef(0);
	const position = (e: PointerEvent) => (stacked ? e.clientY : e.clientX) - grab.current;
	const size = Math.max(1, (stacked ? height : width) - 1);
	const min = Math.min(stacked ? 100 : 195, size * 0.4);
	const max = size - Math.min(stacked ? 125 : 225, size * 0.45);
	const clamp = (px: number) => Math.max(min, Math.min(max, px));
	const initial = stacked ? size * 0.42 : Math.min(490, size * 0.365);
	const actual = clamp(drag ?? (saved ? (size * saved) / 1000 : initial));
	const commit = (px: number) => save(Math.round((clamp(px) * 1000) / size));
	const mode = stacked && !selected ? "list" : layout;
	const split = mode === "split";
	const tracks = split ? `${actual}px 1px minmax(0,1fr)` : "minmax(0,1fr)";
	return (
		<div
			ref={ref}
			className={s.split}
			data-mode={mode}
			data-dragging={drag !== undefined}
			style={{
				gridTemplateColumns: stacked ? "minmax(0,1fr)" : tracks,
				gridTemplateRows: stacked ? tracks : "minmax(0,1fr)",
			}}
		>
			<div className={s.list} id={listId}>
				{list}
			</div>
			{split && (
				<hr
					className={s.divider}
					tabIndex={0}
					aria-label="Resize message list"
					aria-controls={listId}
					aria-orientation={stacked ? "horizontal" : "vertical"}
					aria-valuemin={Math.round(min)}
					aria-valuemax={Math.round(max)}
					aria-valuenow={Math.round(actual)}
					aria-valuetext={`${Math.round(actual)} pixels`}
					title="Drag to resize · Double-click to reset"
					onDoubleClick={() => save(0)}
					onKeyDown={(e) => {
						const direction = stacked ? ["ArrowUp", "ArrowDown"] : ["ArrowLeft", "ArrowRight"];
						if (e.key === direction[0]) commit(actual - 16);
						else if (e.key === direction[1]) commit(actual + 16);
						else if (e.key === "Home") commit(min);
						else if (e.key === "End") commit(max);
						else return;
						e.preventDefault();
						e.stopPropagation();
					}}
					onPointerDown={(e) => {
						if (e.button !== 0 || !e.isPrimary) return;
						grab.current = (stacked ? e.clientY : e.clientX) - actual;
						e.currentTarget.setPointerCapture(e.pointerId);
						setDrag(actual);
					}}
					onPointerMove={(e) => {
						if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
						setDrag(position(e));
					}}
					onPointerUp={(e) => {
						// A final move may still be batched when the pointer is released.
						if (e.currentTarget.hasPointerCapture(e.pointerId)) commit(position(e));
					}}
					onLostPointerCapture={() => setDrag(undefined)}
				/>
			)}
			{reader}
		</div>
	);
}
