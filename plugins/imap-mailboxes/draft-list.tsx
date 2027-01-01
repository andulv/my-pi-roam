import type { ThingId } from "@earendil-works/pi-roam/v1";
import { EditSquareIcon, LockIcon, useAction } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useReducer, useState } from "react";
import { useDrafts } from "./compose-pane.tsx";
import type { DraftRow, Folder, Row, Status } from "./contract.ts";
import s from "./mail.module.css";
import { draftStamp } from "./mailbox-status.ts";
import type { Held } from "./web.tsx";

// Guess for display and the picker only. Publishing requires explicit approval. Prefer top-level
// folders over nested namesakes; Maildir paths use / even for INBOX children.
const draftName =
	/^(drafts?|kladd(er|ar)?|utkast|entwürfe|brouillons|borradores|bozze|rascunhos|concepten|luonnokset|wersje robocze|черновики|下書き|草稿|임시보관함)$/iu;
export function draftFolder(folders: Folder[], configured?: string) {
	if (configured) return folders.some(({ name }) => name === configured) ? configured : null;
	return (
		folders.find(({ name }) => draftName.test(name))?.name ??
		folders.find(({ name }) => draftName.test(name.slice(name.lastIndexOf("/") + 1)))?.name ??
		null
	);
}

type Listing = { access: Held["can"]["compose"]; account: string; drafts: DraftRow[]; error: string };
export function useDraftListing(held: Held, thing: ThingId, status: Status) {
	const { stamp, open } = useDrafts(thing);
	const access = held.can.compose;
	const account = JSON.stringify([thing, status.host, status.port, status.user, status.email]);
	const { overlap } = useAction(held);
	const sync = draftStamp(status);
	const [listing, setListing] = useState<Listing>();
	const [visit, refresh] = useReducer((n: number) => n + 1, 0);
	// biome-ignore lint/correctness/useExhaustiveDependencies: a sync, save, discard or visit to Drafts invalidates the listing.
	useEffect(() => {
		if (!access) {
			setListing(undefined);
			return;
		}
		let active = true;
		void overlap((ctx) => access.listDrafts({}, ctx)).then((result) => {
			if (!active) return;
			const value = result.kind === "done" ? result.value : { drafts: [], error: result.error };
			setListing({ access, account, ...value });
		});
		return () => {
			active = false;
		};
	}, [access, account, overlap, stamp, visit, sync]);
	// Never expose a previous grant's rows, even during the render before cleanup.
	const current = listing && access && listing.access === access && listing.account === account ? listing : undefined;
	return { ready: !access || !!current, drafts: current?.drafts ?? [], error: current?.error, open, refresh };
}

// In Drafts the server already omits our indexed messages (including
// threads) before paging. Elsewhere replace just the hits on this page,
// keeping whole conversations and unsupported provider drafts readable.
export function draftResults(
	drafts: DraftRow[],
	hits: Row[] | undefined,
	firstDraftPage: boolean,
	matchDrafts: boolean,
) {
	if (firstDraftPage) return { editable: drafts, rows: hits };
	if (!matchDrafts || !drafts.length || !hits?.length) return { editable: [], rows: hits };
	const ids = new Set(hits.map((row) => row.id));
	const editable = drafts.filter((draft) => draft.messageIds?.some((id) => ids.has(id)));
	if (!editable.length) return { editable, rows: hits };
	const matched = new Set(editable.flatMap((draft) => draft.messageIds ?? []));
	return { editable, rows: hits.filter((row) => !matched.has(row.id)) };
}

const day = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" });
const time = new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit" });
export function DraftList({
	drafts,
	open,
	status,
}: {
	drafts: DraftRow[];
	open: (id: string) => void;
	status: Status;
}) {
	const frozen = {
		submitting: "Sending…",
		unknown: "Delivery status unknown",
		accepted: "Accepted · Filing incomplete",
	};
	const labels = {
		pending: status.error && !status.phase ? "Sync failed" : "Pending sync",
		synced: "Synced",
		conflict: "Conflict",
		paused: "Sync paused",
	};
	return (
		<section aria-label="Saved on Pi">
			<div className={s.draftHeading}>Saved on Pi · {drafts.length}</div>
			{drafts.map((draft) => {
				const subject = draft.subject.trim() || "(No subject)";
				const to = `To: ${draft.to.join(", ") || "—"}`;
				const date = new Date(draft.updated);
				const access = [
					draft.agentCreated && "Agent-created",
					!draft.submission && draft.shared && (status.agentDrafts ? "Shared with agents" : "Sharing paused"),
				]
					.filter(Boolean)
					.join(" · ");
				const state = draft.submission
					? frozen[draft.submission]
					: draft.state
						? labels[draft.state]
						: access
							? ""
							: "Private";
				const description = [state, access].filter(Boolean).join(" · ");
				return (
					<div key={draft.id} className={s.entry}>
						<button
							type="button"
							className={s.row}
							aria-label={`${draft.submission ? "View" : "Edit"} draft: ${subject} — ${to}`}
							aria-description={description}
							title={`${subject} — ${to} · ${description}`}
							onClick={() => open(draft.id)}
						>
							<span className={s.sender}>
								{draft.submission ? <LockIcon /> : <EditSquareIcon />}
								<strong>{subject}</strong>
							</span>
							{Number.isFinite(date.getTime()) && (
								<time className={s.timestamp} dateTime={date.toISOString()} title={date.toLocaleString()}>
									{day.format(date)}
									<br />
									{time.format(date)}
								</time>
							)}
							<span className={s.subject}>
								{state && <span className={s.draftState}>{state}</span>}
								{state && access && " · "}
								{access && <span className={s.draftAccess}>{access}</span>} · {to}
							</span>
						</button>
					</div>
				);
			})}
		</section>
	);
}
