import type { Status } from "./contract.ts";
import s from "./mail.module.css";

function elapsed(seconds: number) {
	const minutes = Math.floor(seconds / 60);
	return minutes ? `${minutes}m ${seconds % 60}s` : `${seconds}s`;
}
export function ImportView({ status }: { status: Status }) {
	const { progress: p, phase } = status;
	const indexing = phase === "Indexing";
	const count = p?.downloaded ?? 0,
		folders = p?.folders ?? 0;
	const total = p?.total ?? 0,
		done = p?.processed ?? 0;
	const measurable = indexing && total > 0 && done <= total;
	return (
		<section className={s.importView}>
			<small>
				{status.microsoft ? "Microsoft sign-in complete" : "First sync"}
				{p ? ` · ${elapsed(p.seconds)} elapsed` : ""}
			</small>
			<h2>{indexing ? "Building the search index" : phase === "Downloading" ? "Downloading mail" : phase}</h2>
			<progress
				aria-label={indexing ? "Indexing progress" : "Mailbox sync"}
				{...(measurable ? { value: done, max: total } : {})}
			/>
			<div className={s.figures}>
				{p?.measured && (
					<div>
						{count.toLocaleString()} {count === 1 ? "message" : "messages"} on Pi · {folders.toLocaleString()}{" "}
						{folders === 1 ? "folder" : "folders"}
					</div>
				)}
				{indexing &&
					(done ? (
						<div>
							{done.toLocaleString()}
							{measurable ? ` of ${total.toLocaleString()}` : ""} files processed
						</div>
					) : (
						<div>Scanning downloaded files…</div>
					))}
			</div>
			{p && p.quiet >= 90 && (
				<p>
					No new count for {elapsed(p.quiet)}. A large message or a slow server can take time. Pi is still waiting
					for {indexing ? "the indexer" : "the mail server"}.
				</p>
			)}
			<p>
				{indexing
					? "Mail will open when indexing finishes."
					: "Pi downloads all folders before indexing them for search."}{" "}
				You can close this tab and come back later.
			</p>
		</section>
	);
}

// A move can involve both a flag update and an upload. Show upload progress
// against the queued message count, never the sum of the two operations.
export function syncActivity(status: Status) {
	const p = status.progress;
	if (!p) return;
	const t = p.transfer;
	const stage = status.phase === "Syncing" && t ? t.stage : status.phase;
	const queued = status.changes.reduce(
		(sum, c) => sum + (c.action === "move" || c.action === "trash" ? c.count : 0),
		0,
	);
	const uploaded = t?.uploaded ?? 0;
	// A retry might upload only the outstanding subset. mbsync's own total
	// grows as it discovers work, so don't treat it as the final batch size.
	const estimate = stage === "Uploading" && !status.error && uploaded > 0 && uploaded <= queued;
	const percent = estimate
		? Math.min(uploaded === queued ? 100 : 99, Math.round((uploaded * 100) / queued))
		: undefined;
	let badge: string | undefined;
	if (estimate) badge = `${uploaded.toLocaleString()}/${queued.toLocaleString()} syncing`;
	else if (stage === "Updating flags" && t) badge = `${t.flags.toLocaleString()} flags syncing`;
	else if (stage === "Uploading") badge = `${uploaded.toLocaleString()} uploads`;
	else if (stage === "Downloading" && t) badge = `${t.received.toLocaleString()} downloads`;
	else if (stage === "Indexing" && p.processed) badge = `${p.processed.toLocaleString()} indexed`;
	const timing = `${elapsed(p.seconds)} elapsed · ${p.quiet < 2 ? "Active now" : `Last counter change ${elapsed(p.quiet)} ago`}`;
	return {
		stage,
		badge,
		percent,
		timing,
		details: (
			<div className={s.syncActivity}>
				<div>
					{stage} · {timing}
				</div>
				{estimate && <progress aria-label="Estimated upload progress" value={uploaded} max={queued} />}
				{t && (
					<div>
						Uploads: {uploaded.toLocaleString()}
						{estimate && ` of ${queued.toLocaleString()} estimated (${percent}%)`} · Flag updates:{" "}
						{t.flags.toLocaleString()} · Downloads: {t.received.toLocaleString()} · Folders checked: {t.boxes}
					</div>
				)}
				{stage === "Indexing" && (
					<div>{p.processed ? `${p.processed.toLocaleString()} files indexed` : "Scanning files…"}</div>
				)}
				{p.quiet >= 90 && (
					<div>No new count for {elapsed(p.quiet)}. A large message or slow server can take time.</div>
				)}
			</div>
		),
	};
}
