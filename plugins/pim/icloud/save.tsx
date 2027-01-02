import { appendedPath, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import type { MachineId } from "@earendil-works/pi-roam/v1/environments";
import { Files } from "@earendil-works/pi-roam/v1/files";
import { useAction, useComponent, useHeld } from "@earendil-works/pi-roam/v1/web";
import { FilePane, FolderPicker } from "@earendil-works/pi-roam/v1/web/files";
import { useNearestDefaults } from "@earendil-works/pi-roam/v1/web/sessions";
import { useSessionSide } from "@earendil-works/pi-roam/v1/web/transcript";
import { useEffect, useRef, useState } from "react";
import s from "./cloud.module.css";
import type { Ask, Item } from "./library.tsx";

type Props = { workspace: WorkspaceId; ask: Ask; items: Item[]; close: () => void; opened: () => void };
export function Save(props: Props) {
	const defaults = useNearestDefaults(props.workspace);
	const location = defaults.kind === "ready" ? defaults.defaults?.location : undefined;
	const dialog = useRef<HTMLDialogElement>(null);
	useEffect(() => {
		const el = dialog.current;
		el?.showModal();
		return () => el?.close();
	}, []);
	return (
		<dialog className={s.service} ref={dialog} onCancel={props.close}>
			<header>
				<strong>Save to project</strong>
				<span className={s.space} />
				<button type="button" onClick={props.close}>
					Close
				</button>
			</header>
			<section>
				{location?.kind === "folder" ? (
					<Transfer {...props} machine={location.location.machine} start={location.location.folder} />
				) : (
					<p>
						{defaults.kind === "loading"
							? "Checking project…"
							: "Open iCloud in a workspace with a project folder."}
					</p>
				)}
			</section>
		</dialog>
	);
}
const access = ["access"] as const;
// Keep only one browser copy in flight. The Files route owns permission checks and atomic landing.
const limit = 128 * 1024 * 1024;
function unavailable(item: Item) {
	const { name, size } = item;
	if (!name || name.startsWith(".") || /[\\/:\p{Cc}]/u.test(name) || name.length > 255) return "Unsupported filename.";
	if (size == null || (item.photo && size === 0)) return "Original size unknown. Use Download instead.";
	if (size > limit) return "Over the 128 MiB copy limit. Use Download instead.";
	return "";
}
function Transfer({ workspace, machine, start, items, ask, opened }: Props & { machine: MachineId; start: string }) {
	const files = useHeld(Files, { workspace, machine }, access);
	const Picker = useComponent(FolderPicker);
	const side = useSessionSide();
	const [folder, set] = useState(start),
		[picking, pick] = useState(false),
		[busy, wait] = useState(false),
		[progress, note] = useState(""),
		[saved, done] = useState("");
	const stop = useRef<AbortController | undefined>(undefined);
	useEffect(() => () => stop.current?.abort(), []);
	const { run } = useAction(files.kind === "ready" ? files.held : undefined);
	if (files.kind === "loading") return <p>Checking machine access…</p>;
	if (files.kind !== "ready" || files.held.data.access.kind !== "use")
		return <p>Saving requires Use on the project machine.</p>;
	const single = items.length === 1 ? items[0] : undefined;
	const reason = single && unavailable(single);
	const io = files.held.plain;
	async function save() {
		const abort = new AbortController();
		stop.current = abort;
		const signal = abort.signal;
		wait(true);
		let count = 0,
			skipped = 0;
		try {
			for (const item of items) {
				signal.throwIfAborted();
				const name = item.name;
				note(`Saving ${count + skipped + 1} of ${items.length} · ${name}`);
				if (unavailable(item)) {
					skipped++;
					continue;
				}
				const entry = await run((ctx) => io.entry({ folder, name }, ctx));
				if (entry.kind !== "done") throw new Error();
				if (entry.value.kind === "present") {
					if (single) {
						note("This filename already exists. Choose another folder.");
						return;
					}
					skipped++;
					continue;
				}
				const r = await ask({ op: "link", keys: [item.key] });
				if (!r.url) throw new Error();
				const res = await fetch(r.url, { signal });
				if (!res.ok || !res.body || res.headers.get("content-type")?.includes("text/html")) throw new Error();
				const reader = res.body.getReader();
				const parts: BlobPart[] = [];
				let size = 0;
				for (;;) {
					const piece = await reader.read();
					if (piece.done) break;
					size += piece.value.length;
					if (size > limit) {
						await reader.cancel();
						throw new Error();
					}
					parts.push(piece.value);
				}
				signal.throwIfAborted();
				if (size !== item.size) {
					note(`Size mismatch for ${name}. Nothing uploaded for this file. Refresh the listing before retrying.`);
					return;
				}
				note(`Writing ${count + skipped + 1} of ${items.length} · ${name}`);
				const target = await run((ctx) => io.upload({ folder, name }, ctx));
				if (target.kind !== "done") throw new Error();
				const out = await fetch(target.value.url, {
					method: "PUT",
					body: new Blob(parts),
					signal,
					redirect: "error",
				});
				if (out.status !== 200) throw new Error();
				count++;
				if (single) done(appendedPath(folder, name) || "");
			}
			note(single ? `Saved ${single.name}` : `Saved ${count} · Skipped ${skipped}`);
		} catch {
			if (!signal.aborted)
				note(`Transfer stopped. Saved ${count}, skipped ${skipped}. Check the folder and try again.`);
		} finally {
			wait(false);
		}
	}
	if (picking && Picker)
		return (
			<>
				<button type="button" onClick={() => pick(false)}>
					‹ Cancel
				</button>
				<Picker
					frame="inline"
					workspace={workspace}
					machine={machine}
					start={folder}
					onClose={() => pick(false)}
					onPick={(path) => {
						set(path);
						pick(false);
						note("");
					}}
				/>
			</>
		);
	return (
		<>
			<b>{single ? single.name : `${items.length} originals`}</b>
			<p>Destination on the project machine</p>
			<code>{folder}</code>
			<p>
				Copies go through this browser and become visible to people and agents with folder access. Existing
				filenames, unsupported names, unknown sizes and files over 128 MiB are skipped. Closing stops remaining
				transfers.
			</p>
			<div className={s.tools}>
				{reason && <p role="alert">{reason}</p>}
				{!saved && !reason && (
					<>
						<button type="button" disabled={!Picker || busy} onClick={() => pick(true)}>
							Change folder
						</button>
						<button type="button" disabled={busy} className={s.primary} onClick={() => void save()}>
							{single ? "Save copy" : "Save copies"}
						</button>
					</>
				)}
				{side && saved && (
					<button
						type="button"
						className={s.primary}
						onClick={() => {
							opened();
							side.open(FilePane, { machine, path: saved });
						}}
					>
						Open in Pi
					</button>
				)}
			</div>
			<output>{progress}</output>
		</>
	);
}
