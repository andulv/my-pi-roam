import { int, type ThingId } from "@earendil-works/pi-roam/v1";
import {
	DescriptionIcon,
	MenuIcon,
	plugin,
	slotOf,
	useHost,
	usePageSlot,
	ViewColumn2Icon,
} from "@earendil-works/pi-roam/v1/web";
import { type PointerEvent, type ReactNode, useId, useLayoutEffect, useRef, useState } from "react";
import { pageSize } from "./contract.ts";
import s from "./mail.module.css";

// One current position per list or reader. Scrolls need no React renders or browser storage.
export const scrollPosition = plugin("catherder.imap-mailboxes").pageSlot("scroll", { initial: { key: "", top: 0 } });
export function useScrollPosition<T extends HTMLElement>(part: string, key: string, ready: boolean) {
	const ref = useRef<T>(null);
	const position = slotOf(useHost(), scrollPosition, part);
	useLayoutEffect(() => {
		const node = ref.current;
		if (!node || !ready) return;
		const saved = position.read();
		let observer: ResizeObserver | undefined;
		let applied = -1;
		if (saved.key === key) {
			// A hidden pane or a formatted message can acquire its height after mount.
			const restore = () => {
				node.scrollTop = saved.top;
				applied = node.scrollTop;
				if (applied >= saved.top - 1) observer?.disconnect();
			};
			restore();
			if (applied < saved.top - 1) {
				observer = new ResizeObserver(restore);
				observer.observe(node);
				for (const letter of node.querySelectorAll(":scope > section")) observer.observe(letter);
			}
		} else position.remove();
		const remember = () => {
			// Ignore our own (possibly clamped) scroll. A user scroll ends restoration.
			if (node.scrollTop === applied) return;
			applied = -1;
			observer?.disconnect();
			position.set({ key, top: node.scrollTop });
		};
		node.addEventListener("scroll", remember);
		return () => {
			observer?.disconnect();
			node.removeEventListener("scroll", remember);
		};
	}, [position, key, ready]);
	return ref;
}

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

export function lastPageOffset(total: number) {
	return Math.floor(Math.max(0, total - 1) / pageSize) * pageSize;
}
export function Pager({
	offset,
	length,
	total,
	go,
}: {
	offset: number;
	length: number | undefined;
	total: number;
	go: (offset: number) => void;
}) {
	const last = lastPageOffset(total);
	function button(label: string, target: number, path: string) {
		return (
			<button
				type="button"
				title={label}
				aria-label={label}
				disabled={length === undefined || target === offset || target < 0 || target > last}
				onClick={() => go(target)}
			>
				<svg
					viewBox="0 0 20 20"
					width="18"
					height="18"
					aria-hidden="true"
					fill="none"
					stroke="currentColor"
					strokeWidth="1.7"
					strokeLinecap="round"
					strokeLinejoin="round"
				>
					<path d={path} />
				</svg>
			</button>
		);
	}
	return (
		<nav className={s.pager} aria-label="Mail pages">
			{button("First page", 0, "M5 5v10 M14 5l-5 5 5 5")}
			{button("Previous page", offset - pageSize, "M12 5l-5 5 5 5")}
			<span aria-live="polite">
				{length === undefined ? "" : length ? `${offset + 1}–${offset + length} of ${total}` : "0 of 0"}
			</span>
			{button("Next page", offset + pageSize, "M8 5l5 5-5 5")}
			{button("Last page", last, "M15 5v10 M6 5l5 5-5 5")}
		</nav>
	);
}

// Same pointer capture, keyboard sizing and reset behavior for both splitters.
export function useDivider({
	label,
	controls,
	stacked = false,
	min,
	max,
	preferred,
	save,
	reset,
}: {
	label: string;
	controls: string;
	stacked?: boolean;
	min: number;
	max: number;
	preferred: number;
	save: (px: number) => void;
	reset: () => void;
}) {
	const [drag, setDrag] = useState<number>();
	const grab = useRef(0);
	const position = (e: PointerEvent) => (stacked ? e.clientY : e.clientX) - grab.current;
	const clamp = (px: number) => Math.max(min, Math.min(max, px));
	const actual = clamp(drag ?? preferred);
	const commit = (px: number) => save(clamp(px));
	const divider = (
		<hr
			className={s.divider}
			tabIndex={0}
			aria-label={label}
			aria-controls={controls}
			aria-orientation={stacked ? "horizontal" : "vertical"}
			aria-valuemin={Math.round(min)}
			aria-valuemax={Math.round(max)}
			aria-valuenow={Math.round(actual)}
			aria-valuetext={`${Math.round(actual)} pixels`}
			title="Drag to resize · Double-click to reset"
			onDoubleClick={reset}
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
	);
	return { actual, divider, dragging: drag !== undefined };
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
	const size = Math.max(1, (stacked ? height : width) - 1);
	const min = Math.min(stacked ? 100 : 195, size * 0.4);
	const max = size - Math.min(stacked ? 125 : 225, size * 0.45);
	const initial = stacked ? size * 0.42 : Math.min(490, size * 0.39);
	const { actual, divider, dragging } = useDivider({
		label: "Resize message list",
		controls: listId,
		stacked,
		min,
		max,
		preferred: saved ? (size * saved) / 1000 : initial,
		save: (px) => save(Math.round((px * 1000) / size)),
		reset: () => save(0),
	});
	const mode = stacked && !selected ? "list" : layout;
	const split = mode === "split";
	const tracks = split ? `${actual}px 1px minmax(0,1fr)` : "minmax(0,1fr)";
	return (
		<div
			ref={ref}
			className={s.split}
			data-mode={mode}
			data-dragging={dragging}
			style={{
				gridTemplateColumns: stacked ? "minmax(0,1fr)" : tracks,
				gridTemplateRows: stacked ? tracks : "minmax(0,1fr)",
			}}
		>
			<div className={s.list} id={listId}>
				{list}
			</div>
			{split && divider}
			{reader}
		</div>
	);
}
