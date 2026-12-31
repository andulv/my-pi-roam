import { ContextMenu, usePopup } from "@earendil-works/pi-roam/v1/web";
import { type KeyboardEvent, type ReactElement, useCallback, useLayoutEffect, useRef, useState } from "react";
import { useCompose } from "./compose-pane.tsx";
import type { Row } from "./contract.ts";
import s from "./mail.module.css";
import type { MailDrag } from "./mail-drag.ts";
import type { OpenMessage } from "./message-pane.tsx";

const day = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" });
const dated = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", year: "numeric" });
const clock = new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit" });
function Timestamp({ seconds }: { seconds: number }) {
	const date = new Date(seconds * 1000);
	if (!Number.isFinite(date.getTime())) return null;
	const format = date.getFullYear() === new Date().getFullYear() ? day : dated;
	return (
		<time className={s.timestamp} dateTime={date.toISOString()} title={date.toLocaleString()}>
			{format.format(date)}
			<br />
			{clock.format(date)}
		</time>
	);
}
function correspondents(row: Row) {
	if (!row.recipients) return row.from || "Unknown sender";
	const { to, cc } = row.recipients;
	return [to && `To: ${to}`, cc && `Cc: ${cc}`].filter(Boolean).join(" · ") || "Undisclosed recipients";
}
// Separate a simple display name and address visually, retaining the full
// header in the tooltip. Leave recipient lists and complex senders intact.
function sender(text: string) {
	const parts = /^([^<>]+)<([^<>@\s]+@[^<>@\s]+)>$/.exec(text);
	if (!parts) return text;
	const name = parts[1].trim().replace(/^"(.+)"$/, "$1");
	return name ? (
		<>
			{name} <span className={s.address}>{parts[2]}</span>
		</>
	) : (
		text
	);
}
// Reading a message and checking it are independent. Use IDs, not indexes,
// so a refresh can insert new messages without changing a selection's meaning.
export function useSelection(rows: Row[] | undefined, enabled: boolean) {
	const [checked, check] = useState<string[]>([]);
	const anchor = useRef<string>(undefined);
	const clear = useCallback(() => {
		anchor.current = undefined;
		check([]);
	}, []);
	useLayoutEffect(() => {
		if (!enabled || !rows) return clear();
		const present = new Set(rows.map((r) => r.id));
		if (!present.has(anchor.current ?? "")) anchor.current = undefined;
		check((ids) => (ids.every((id) => present.has(id)) ? ids : ids.filter((id) => present.has(id))));
	}, [enabled, rows, clear]);
	function mark(id: string) {
		anchor.current = id;
	}
	function toggle(id: string) {
		mark(id);
		check((ids) => (ids.includes(id) ? ids.filter((item) => item !== id) : [...ids, id]));
	}
	function extend(to: number, fallback: number, add: boolean) {
		if (!rows) return;
		const found = rows.findIndex((r) => r.id === anchor.current);
		const start = found < 0 ? fallback : found;
		mark(rows[start].id);
		const range = rows.slice(Math.min(to, start), Math.max(to, start) + 1).map((r) => r.id);
		check((ids) => (add ? [...new Set([...ids, ...range])] : range));
	}
	function all() {
		anchor.current = undefined;
		check(rows?.map((r) => r.id) ?? []);
	}
	return { checked, clear, all, toggle, extend, mark };
}
export type Selection = ReturnType<typeof useSelection>;

function MessageMenu({
	children,
	action,
	label,
	id,
	threads,
}: {
	children: ReactElement;
	action: () => void;
	label: string;
	id: string;
	threads: boolean;
}) {
	const compose = useCompose();
	const source = { id, thread: threads };
	const popup = usePopup();
	return (
		<ContextMenu.Root popup={popup}>
			<ContextMenu.Trigger render={children} />
			<ContextMenu.Portal>
				<ContextMenu.Positioner>
					<ContextMenu.Popup aria-label="Message actions">
						<ContextMenu.Item onClick={action}>{label}</ContextMenu.Item>
						{compose && (
							<>
								<ContextMenu.Item onClick={() => compose("reply", source)}>Reply</ContextMenu.Item>
								<ContextMenu.Item onClick={() => compose("replyAll", source)}>Reply all</ContextMenu.Item>
								<ContextMenu.Item onClick={() => compose("forward", source)}>Forward</ContextMenu.Item>
							</>
						)}
					</ContextMenu.Popup>
				</ContextMenu.Positioner>
			</ContextMenu.Portal>
		</ContextMenu.Root>
	);
}
export function MessageList({
	openMessage,
	threads,
	listOnly,
	rows,
	id,
	open,
	preview,
	selection,
	drag,
	focusMove,
}: {
	rows: Row[];
	openMessage: OpenMessage;
	threads: boolean;
	listOnly: boolean;
	id: string;
	open: (id: string) => void;
	preview: (id: string) => void;
	selection?: Selection;
	drag: MailDrag;
	focusMove: () => void;
}) {
	// In list-only mode a single click hides the source button. Give a mouse
	// double-click a chance to finish there; previews and keyboard opens stay instant.
	const delayed = useRef<ReturnType<typeof setTimeout>>(undefined);
	useLayoutEffect(() => {
		if (listOnly) return () => clearTimeout(delayed.current);
	}, [listOnly]);
	const [cursor, setCursor] = useState("");
	const buttons = useRef(new Map<string, HTMLButtonElement>());
	const current = rows.findIndex((r) => r.id === cursor);
	const tabStop =
		current >= 0
			? current
			: Math.max(
					0,
					rows.findIndex((r) => r.id === id),
				);
	// Keep the active row in view as the phone reader opens below the list.
	useLayoutEffect(() => {
		const button = buttons.current.get(id);
		if (button?.offsetHeight) button.scrollIntoView({ block: "nearest" });
	}, [id]);
	function keyDown(e: KeyboardEvent, index: number) {
		if (e.altKey || e.nativeEvent.isComposing) return;
		clearTimeout(delayed.current);
		const key = e.key;
		const mod = e.ctrlKey || e.metaKey;
		const row = rows[index];
		const destination =
			key === "ArrowDown"
				? index + 1
				: key === "ArrowUp"
					? index - 1
					: key === "Home"
						? 0
						: key === "End"
							? rows.length - 1
							: undefined;
		if (destination !== undefined) {
			const next = rows[destination];
			if (next) {
				if (selection && e.shiftKey) selection.extend(destination, index, mod);
				else if (!mod) {
					selection?.mark(next.id);
					preview(next.id);
				}
				buttons.current.get(next.id)?.focus();
			}
		} else if (key === "Enter" && mod) {
			if (!e.repeat) openMessage.open(row.id, threads);
		} else if (key === "Enter" && !mod) {
			selection?.mark(row.id);
			open(row.id);
		} else if (selection && mod && key.toLowerCase() === "a" && !e.shiftKey) selection.all();
		else if (selection && key === " ") {
			if (!e.repeat) {
				if (e.shiftKey) selection.extend(index, index, mod);
				else selection.toggle(row.id);
			}
		} else if (selection?.checked.length && key === "Escape") selection.clear();
		else if (selection?.checked.length && !mod && key.toLowerCase() === "m") focusMove();
		else return;
		e.preventDefault();
		e.stopPropagation();
	}
	return rows.map((row, i) => {
		const checked = selection?.checked.includes(row.id) ?? false;
		const detach = () => {
			clearTimeout(delayed.current);
			openMessage.open(row.id, threads);
		};
		const subject = row.subject || "(No subject)";
		const from = correspondents(row);
		const navigation = {
			tabIndex: i === tabStop ? 0 : -1,
			onFocus: () => setCursor(row.id),
			onKeyDown: (e: KeyboardEvent) => keyDown(e, i),
		};
		return (
			<div key={row.id} className={s.entry} data-dragging={drag.ids?.includes(row.id)} data-unread={row.unread}>
				{selection && (
					<label className={s.pick} title="Select · Shift-click for a range">
						<input
							{...navigation}
							type="checkbox"
							aria-label={`Select ${subject}`}
							checked={checked}
							onChange={(e) => {
								const click = e.nativeEvent as MouseEvent;
								if (click.shiftKey) selection.extend(i, 0, click.ctrlKey || click.metaKey);
								else selection.toggle(row.id);
							}}
						/>
					</label>
				)}
				<MessageMenu id={row.id} threads={threads} label={openMessage.label} action={detach}>
					<button
						{...navigation}
						ref={(el) => {
							if (el) buttons.current.set(row.id, el);
							else buttons.current.delete(row.id);
						}}
						type="button"
						aria-pressed={id === row.id}
						aria-description={
							selection ? (checked ? "Selected. Space to deselect." : "Space to select.") : undefined
						}
						className={s.row}
						title={`${from} — ${subject}`}
						draggable={drag.enabled}
						onDragStart={(e) => drag.start(e, checked && selection ? selection.checked : [row.id])}
						onDragEnd={drag.end}
						onDoubleClick={(e) => {
							if (!e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey) detach();
						}}
						onClick={(e) => {
							clearTimeout(delayed.current);
							const mod = e.ctrlKey || e.metaKey;
							if (selection && e.shiftKey) selection.extend(i, 0, mod);
							else if (selection && mod) selection.toggle(row.id);
							else if (e.detail < 2) {
								selection?.mark(row.id);
								if (listOnly && e.detail === 1 && (e.nativeEvent as PointerEvent).pointerType !== "touch")
									delayed.current = setTimeout(() => open(row.id), 300);
								else open(row.id);
							}
						}}
					>
						<span className={s.sender}>
							{row.unread && <i role="img" aria-label="Unread" />}
							<strong>{row.recipients ? from : sender(from)}</strong>
						</span>
						<Timestamp seconds={row.date} />
						<span className={s.subject}>
							{row.attachment && (
								<svg
									role="img"
									aria-label="Attachment"
									viewBox="0 0 16 16"
									width="14"
									height="14"
									fill="none"
									stroke="currentColor"
									strokeWidth="1.4"
									strokeLinecap="round"
								>
									<title>Attachment</title>
									<path d="m13 7-6.2 6.2a3.5 3.5 0 0 1-5-5L8.4 1.6a2.5 2.5 0 0 1 3.5 3.6l-6.2 6.2a1.5 1.5 0 0 1-2.1-2.1L9 4" />
								</svg>
							)}
							{subject}
							{row.count > 1 ? ` (${row.count})` : ""}
						</span>
					</button>
				</MessageMenu>
			</div>
		);
	});
}
