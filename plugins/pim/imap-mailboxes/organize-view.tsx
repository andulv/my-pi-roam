import {
	AddIcon,
	CheckIcon,
	CloseSmallIcon,
	DeleteIcon,
	KeyboardIcon,
	Popover,
	useAction,
	usePopup,
} from "@earendil-works/pi-roam/v1/web";
import { type RefObject, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { EditResult, Folder, Status } from "./contract.ts";
import s from "./mail.module.css";
import type { Selection } from "./message-list.tsx";
import type { Held } from "./web.tsx";

type Editing = { held: Held; status: Status; poll: () => Promise<void> };

export function NewFolder({ held, status, poll, reveal }: Editing & { reveal: (name: string) => void }) {
	const action = useAction(held);
	const [folder, setFolder] = useState<string>();
	const [error, setError] = useState("");
	const input = useRef<HTMLInputElement>(null);
	const creating = folder !== undefined;
	const busy = action.pending || !!status.phase;
	useLayoutEffect(() => {
		if (creating) input.current?.focus();
	}, [creating]);
	async function create(name: string) {
		setError("");
		const r = await action.run((ctx) => held.can.organize!.create_folder({ folder: name }, ctx));
		if (r.kind === "done") {
			if (r.value.changed) {
				setFolder(undefined);
				reveal(name);
			}
			setError(r.value.error || r.value.failed[0]?.error || "");
		}
		await poll();
	}
	return (
		<div className={s.newFolder}>
			{creating ? (
				<form
					onSubmit={(e) => {
						e.preventDefault();
						if (!busy && folder.trim()) void create(folder.trim());
					}}
				>
					<input
						ref={input}
						required
						maxLength={1024}
						aria-label="Folder name"
						placeholder="Accounting/2026"
						disabled={busy}
						value={folder}
						onChange={(e) => setFolder(e.target.value)}
						onKeyDown={(e) => {
							if (e.key === "Escape") {
								e.stopPropagation();
								setFolder(undefined);
								setError("");
							}
						}}
					/>
					<button type="submit" disabled={busy || !folder.trim()}>
						Create
					</button>
					<button
						type="button"
						disabled={action.pending}
						onClick={() => {
							setFolder(undefined);
							setError("");
						}}
					>
						Cancel
					</button>
				</form>
			) : (
				<button type="button" disabled={busy} onClick={() => setFolder("")}>
					<AddIcon /> New folder
				</button>
			)}
			{(error || action.error) && (
				<div role="alert" className={s.failure}>
					{action.error || error}
				</div>
			)}
		</div>
	);
}

// Buttons and drops share one in-flight lock, result display and refresh path.
export function useOrganize({
	held,
	status,
	from,
	folders,
	poll,
	onMoved,
}: Editing & {
	from: string;
	folders: Folder[];
	onMoved: (ids: string[]) => void;
}) {
	const organize = held.can.organize;
	const action = useAction(held);
	const [result, show] = useState<EditResult>();
	const [notice, notify] = useState("");
	const busy = action.pending || !!status.phase;
	const destinations = folders.filter(({ name }) => name && name !== from);
	const trash = status.trashFolder;
	useEffect(() => {
		if (!notice) return;
		const timer = setTimeout(() => notify(""), 4500);
		return () => clearTimeout(timer);
	}, [notice]);
	async function move(to: string, messages: string[], toTrash = false) {
		if (!from || !organize || busy || !messages.length || !destinations.some((f) => f.name === to)) return;
		show(undefined);
		notify("");
		const r = await action.run((ctx) =>
			toTrash ? organize.trash({ from, messages }, ctx) : organize.move({ from, to, messages }, ctx),
		);
		if (r.kind === "done") {
			const { changed, failed, error } = r.value;
			if (error || failed.length) show(r.value);
			else if (changed) notify(`Moved ${changed} ${changed === 1 ? "message" : "messages"} to ${to}`);
			if (changed) onMoved(messages.filter((id) => !failed.some((item) => item.id === id)));
		}
		await poll();
	}
	return { from, destinations, trash, busy, pending: action.pending, move, notice, result, error: action.error };
}

function Shortcuts() {
	const popup = usePopup();
	return (
		<Popover.Root popup={popup}>
			<Popover.Trigger
				render={
					<button type="button" title="Mail shortcuts" aria-label="Mail shortcuts" className={s.shortcuts}>
						<KeyboardIcon />
					</button>
				}
			/>
			<Popover.Portal>
				<Popover.Positioner align="end" sideOffset={4}>
					<Popover.Popup className={s.help} aria-label="Mail shortcuts">
						<strong>Message list</strong>
						<dl>
							<dt>↑ ↓ · Home · End</dt>
							<dd>Browse this page</dd>
							<dt>Enter · Esc</dt>
							<dd>Open · Back to list</dd>
							<dt>Ctrl/⌘ + Enter</dt>
							<dd>Open separately</dd>
							<dt>Space · Ctrl/⌘ click</dt>
							<dd>Toggle selection</dd>
							<dt>Shift + ↑ ↓ or click</dt>
							<dd>Select a range</dd>
							<dt>Ctrl/⌘ + A</dt>
							<dd>Select this page</dd>
							<dt>M</dt>
							<dd>Focus Move to</dd>
							<dt>Esc</dt>
							<dd>Clear selection</dd>
						</dl>
						<strong>Folders</strong>
						<dl>
							<dt>↑ ↓ · Enter</dt>
							<dd>Select · Confirm</dd>
							<dt>← →</dt>
							<dd>Collapse · Expand</dd>
						</dl>
						Drag mail or a folder onto its new parent. Hold over a collapsed folder to expand it. Right-click a
						folder for more actions.
					</Popover.Popup>
				</Popover.Positioner>
			</Popover.Portal>
		</Popover.Root>
	);
}

export function Organize({
	edits,
	manage,
	readerOnly,
	messages,
	count,
	selection,
	destination,
	dragHint,
	onBack,
}: {
	edits: ReturnType<typeof useOrganize>;
	manage: boolean;
	readerOnly: boolean;
	messages: string[];
	count: number;
	selection: Selection;
	destination: RefObject<HTMLSelectElement | null>;
	dragHint: string;
	onBack: () => void;
}) {
	const { from, trash, destinations, busy, move, pending, result, error, notice } = edits;
	const [to, setTo] = useState("");
	const target = destinations.some(({ name }) => name === to) ? to : "";
	const some = messages.length > 0;
	const all = some && messages.length === count;
	const summary = readerOnly && some ? "Current message" : `${messages.length} selected`;
	return (
		<>
			<div className={s.organize} data-active={some}>
				{from ? (
					<>
						<div className={s.selection}>
							{!readerOnly && (
								<label className={s.pick} title="Select all messages on this page">
									<input
										ref={(el) => {
											if (el) el.indeterminate = some && !all;
										}}
										type="checkbox"
										aria-label="Select all messages on this page"
										disabled={!count}
										checked={all}
										onChange={all ? selection.clear : selection.all}
										onKeyDown={(e) => {
											if (some && e.key === "Escape") selection.clear();
											else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "a") selection.all();
											else return;
											e.preventDefault();
											e.stopPropagation();
										}}
									/>
								</label>
							)}
							<small aria-live="polite">{summary}</small>
							{!readerOnly && some && (
								<button
									type="button"
									title="Clear selection (Esc)"
									aria-label="Clear selection"
									onClick={selection.clear}
								>
									<CloseSmallIcon />
								</button>
							)}
						</div>
						<select
							ref={destination}
							aria-label="Move to"
							value={target}
							disabled={busy || !some}
							onChange={(e) => setTo(e.target.value)}
							onKeyDown={(e) => {
								if (e.key === "Escape" && !readerOnly) {
									e.stopPropagation();
									onBack();
								}
							}}
						>
							<option value="">Move to…</option>
							{destinations.map(({ name }) => (
								<option key={name} value={name}>
									{name}
								</option>
							))}
						</select>
						<button
							type="button"
							className={s.move}
							disabled={busy || !some || !target}
							onClick={() => move(target, messages)}
						>
							Move
						</button>
						{trash !== from && (
							<button
								type="button"
								className={s.trash}
								aria-label="Move to Trash"
								disabled={busy || !some || !destinations.some((d) => d.name === trash)}
								title={trash ? `Move to Trash · ${trash}` : "Move to Trash"}
								onClick={() => move(trash, messages, true)}
							>
								<DeleteIcon />
							</button>
						)}
						{!trash && (
							<small>
								{manage
									? "Choose a Trash folder in Settings."
									: "Ask an administrator to choose a Trash folder."}
							</small>
						)}
					</>
				) : (
					<small>To move mail, choose a specific folder and switch to Messages.</small>
				)}
				<output className={s.notice} data-dragging={!!dragHint} title={notice}>
					{pending
						? "Moving…"
						: dragHint
							? dragHint
							: notice && (
									<>
										<CheckIcon />
										{notice}
									</>
								)}
				</output>
				{from && !readerOnly && <Shortcuts />}
			</div>
			{(result || error) && (
				<div role="alert" className={s.failure}>
					{error || result?.error}
					{result && result.failed.length > 0 && (
						<details>
							<summary>
								{result.changed} moved · {result.failed.length} failed
							</summary>
							{result.failed.map(({ id, error }) => (
								<div key={id}>
									{id}: {error}
								</div>
							))}
						</details>
					)}
				</div>
			)}
		</>
	);
}
