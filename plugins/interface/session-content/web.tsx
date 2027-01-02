import { IconButton } from "@earendil-works/elanor-react";
import { defineFacet } from "@earendil-works/pi-roam/v1";
import { AgentConversation } from "@earendil-works/pi-roam/v1/sessions";
import {
	type ConversationView,
	createPortal,
	type EntryRecord,
	type LiveState,
	Popover,
	pageHold,
	useAction,
	useComponent,
	useHeld,
	usePopup,
	useWorkspace,
} from "@earendil-works/pi-roam/v1/web";
import { type SessionPartProps, TranscriptEntryLink } from "@earendil-works/pi-roam/v1/web/transcript";
import { useEffect, useMemo, useState } from "react";
import styles from "./index.module.css";
import { append, empty, type Id, type Turn } from "./outline.ts";
import { activity, type Ledger, totals } from "./status.ts";

export default defineFacet((_host, self) => {
	pageHold(self, Contents);
});

// Pi Roam 1.12 has no transcript toolbar slot. Portal into each transcript's
// stationary frame, outside the scrolling list, including read-only panes.
const selector = "section[data-transcript]";
function Contents() {
	const link = useComponent(TranscriptEntryLink);
	const [frames, setFrames] = useState<HTMLElement[]>([]);
	useEffect(() => {
		if (!link) return;
		const scan = () => setFrames(Array.from(document.querySelectorAll<HTMLElement>(selector)));
		const hasFrame = (node: Node) =>
			node instanceof Element && (node.matches(selector) || node.querySelector(selector));
		const observer = new MutationObserver((records) => {
			// Ignore streaming text, scrolling rows and the portal's own updates.
			if (
				records.some(
					(r) =>
						r.type === "attributes" ||
						Array.from(r.addedNodes).some(hasFrame) ||
						Array.from(r.removedNodes).some(hasFrame),
				)
			)
				scan();
		});
		observer.observe(document.body, {
			childList: true,
			subtree: true,
			attributeFilter: ["data-transcript", "data-coding-session", "data-transcript-session"],
		});
		scan();
		return () => observer.disconnect();
	}, [link]);
	if (!link) return null;
	return (
		<>
			{frames.map((frame) => {
				const host = frame.closest<HTMLElement>("[data-coding-session], [data-transcript-session]");
				const session = (host?.dataset.codingSession ?? host?.dataset.transcriptSession) as
					| SessionPartProps["session"]
					| undefined;
				const conversation = frame.dataset.transcript as SessionPartProps["conversation"] | undefined;
				if (!session || !conversation) return null;
				return createPortal(
					<SessionBar session={session} conversation={conversation} />,
					frame,
					`${session}/${conversation}`,
				);
			})}
		</>
	);
}

function Button({ target, history }: { target: SessionPartProps; history: History }) {
	const popup = usePopup();
	return (
		<Popover.Root popup={popup}>
			<Popover.Trigger
				render={<IconButton aria-label="Table of contents" title="Table of contents" hierarchy="tertiary" />}
			>
				<svg
					aria-hidden="true"
					width="18"
					height="18"
					viewBox="0 0 20 20"
					fill="none"
					stroke="currentColor"
					strokeWidth="1.7"
					strokeLinecap="round"
				>
					<path d="M3 5h.2M3 10h.2M3 15h.2M7 5h10M7 10h10M7 15h6" />
				</svg>
			</Popover.Trigger>
			<Popover.Portal>
				<Popover.Positioner side="bottom" align="end">
					<Popover.Popup className={styles.panel} aria-label="Table of contents">
						{popup.open && <Index target={target} history={history} close={() => popup.onOpenChange(false)} />}
					</Popover.Popup>
				</Popover.Positioner>
			</Popover.Portal>
		</Popover.Root>
	);
}

type History = ReturnType<typeof useHistory>;
function useHistory(target: SessionPartProps) {
	const [prefix, save] = useState(empty);
	const hold = useHeld(AgentConversation, target, ["view"] as const);
	const feed = hold.kind === "ready" ? hold.held : undefined;
	const reader = feed?.can.read;
	const view = feed?.data.view as ConversationView | null | undefined;
	const { overlap } = useAction(feed);
	const before = view?.before;
	const [error, setError] = useState("");
	const pending = before !== undefined && (prefix.last ?? 0) < before;
	// The feed only carries a tail window. Read missing history in ascending
	// order, allowing a page to end inside a turn. Both query bounds are inclusive.
	useEffect(() => {
		if (!reader || !pending || error) return;
		let cancelled = false;
		const minEntry = ((prefix.last ?? 0) + 1) as Id;
		void overlap((ctx) => reader.entries({ minEntry, maxEntry: before, order: "ascending", limit: 100 }, ctx)).then(
			(result) => {
				if (cancelled) return;
				if (result.kind === "failed") return setError(result.error);
				const next = append(prefix, result.value.items as EntryRecord[]);
				if (next.last === prefix.last) setError("Could not load earlier messages.");
				else save(next);
			},
		);
		return () => {
			cancelled = true;
		};
	}, [reader, pending, error, prefix, before, overlap]);
	// Do not join a partial prefix to a disjoint tail: tool calls and answers
	// would temporarily belong to the wrong prompt.
	const entries = view?.entries;
	// Retain each committed summary when the live window rolls past it. A
	// streaming update with no new entry does not reprocess the transcript.
	useEffect(() => {
		if (!pending && entries && (entries.at(-1)?.id ?? 0) > (prefix.last ?? 0)) save(append(prefix, entries));
	}, [entries, pending, prefix]);
	const outline = view ? prefix : undefined;
	const unavailable = hold.kind === "failed" || hold.kind === "unavailable" || (feed && !reader);
	return { outline, pending, error, setError, unavailable, docs: view?.docs };
}

function Index({ target, history, close }: { target: SessionPartProps; history: History; close: () => void }) {
	const { outline, pending, error, setError, unavailable } = history;
	if (unavailable) return <p>Conversation unavailable.</p>;
	if (!outline) return <output>Loading conversation…</output>;
	return (
		<>
			<header className={styles.header}>
				<strong>Table of contents</strong>
				<span>
					{outline.userCount} {outline.userCount === 1 ? "user message" : "user messages"}
				</span>
			</header>
			<ol
				className={styles.list}
				data-density={outline.userCount >= 20 ? "dense" : outline.userCount >= 8 ? "compact" : "normal"}
			>
				{error ? (
					<li role="alert">
						{error}{" "}
						<button type="button" onClick={() => setError("")}>
							Retry
						</button>
					</li>
				) : pending ? (
					<li>
						<output>Loading earlier messages…</output>
					</li>
				) : (
					!outline.count && <li>No messages yet.</li>
				)}
				{outline.rows.map((row) => (
					<li key={row.id}>
						{"marker" in row ? (
							<div className={styles.marker}>{row.marker}</div>
						) : (
							<TranscriptEntryLink {...target} entry={row.id}>
								{(href) =>
									"sender" in row ? (
										<a
											className={styles.exchange}
											href={href}
											onClick={close}
											title={`${row.sender}: ${row.title}`}
										>
											<span>{row.sender}</span>
											<span>{row.title}</span>
										</a>
									) : (
										<a className={styles.row} href={href} onClick={close}>
											<span className={styles.number}>{row.number}</span>
											<span className={styles.body}>
												<strong title={row.title}>{row.title}</strong>
												{row.answer && <em title={row.answer}>{row.answer}</em>}
												{row.rounds > 0 && <span>{metrics(row)}</span>}
												{row.start > 0 && (
													<span>
														{date.format(row.start)}
														{duration(row)}
													</span>
												)}
											</span>
										</a>
									)
								}
							</TranscriptEntryLink>
						)}
					</li>
				))}
			</ol>
		</>
	);
}

const date = new Intl.DateTimeFormat(undefined, {
	weekday: "short",
	month: "short",
	day: "numeric",
	hour: "numeric",
	minute: "2-digit",
});
const compact = new Intl.NumberFormat(undefined, { notation: "compact", maximumFractionDigits: 1 });
function duration({ start, end }: Turn) {
	if (end <= start) return "";
	const s = Math.max(1, Math.round((end - start) / 1000));
	return ` (${s >= 60 ? `${Math.floor(s / 60)}m ` : ""}${s % 60}s)`;
}
function metrics(t: Turn) {
	const parts = [`${t.rounds} round${t.rounds === 1 ? "" : "s"}`];
	if (t.calls) parts.push(`${t.calls} tool call${t.calls === 1 ? "" : "s"}${t.failed ? ` (${t.failed} failed)` : ""}`);
	if (t.input)
		parts.push(
			`in ${compact.format(t.input)}${t.cached ? ` (${Math.round((t.cached * 100) / t.input)}% cached)` : ""}`,
		);
	if (t.output) parts.push(`out ${compact.format(t.output)}`);
	if (t.cost) parts.push(`$${t.cost.toFixed(2)}`);
	return parts.join(" · ");
}

const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
function SessionBar(target: SessionPartProps) {
	const workspace = useWorkspace(target.session, ["info"] as const);
	const title = workspace.kind === "ready" ? workspace.held.data.info.name : "Session";
	const history = useHistory(target);
	const { outline, docs, pending, unavailable, error, setError } = history;
	const live = docs?.["pi.live"] as LiveState | undefined;
	const ledger = docs?.["pi.usage"] as unknown as Ledger | undefined;
	const usage = useMemo(() => totals(ledger), [ledger]);
	const state = unavailable ? "Unavailable" : docs ? activity(live) : "Loading";
	const stats = outline?.stats;
	return (
		<section className={styles.bar} aria-label="Session status" data-session-status="">
			<div className={styles.heading}>
				<strong title={title}>{title}</strong>
				<span className={styles.state} data-active={Boolean(live?.run || live?.compactions?.length)}>
					{state}
				</span>
				<Button target={target} history={history} />
			</div>
			<div className={styles.stats}>
				{docs && !unavailable && (
					<>
						<span
							title={`Input: ${usage.input.toLocaleString()} tokens, including ${usage.cached.toLocaleString()} cached. Output: ${usage.output.toLocaleString()}, including ${usage.reasoning.toLocaleString()} reported reasoning tokens.`}
						>
							<b>Tokens</b> ↑ {compact.format(usage.input)}{" "}
							<small>({usage.input ? Math.round((100 * usage.cached) / usage.input) : 0}% cached)</small> ↓{" "}
							{compact.format(usage.output)}
						</span>
						{error ? (
							<button type="button" onClick={() => setError("")}>
								Retry counts
							</button>
						) : pending ? (
							<span>Counting messages…</span>
						) : (
							stats && (
								<>
									<span title="Sent messages, attachments and mentions, and assistant responses (including tool rounds)">
										<b>Messages</b> ↑ {outline.count}{" "}
										<small>
											<svg
												viewBox="0 0 16 16"
												width="13"
												height="13"
												stroke="currentColor"
												strokeWidth="1.5"
												fill="none"
												aria-hidden="true"
											>
												<path d="M6 9l5-5a2 2 0 0 1 3 3l-6 6a3.5 3.5 0 0 1-5-5l6-6" />
											</svg>
											{stats.attachments}
										</small>{" "}
										↓ {stats.replies}
									</span>
									<span title={`${stats.tools} model tool calls, ${stats.failures} failed`}>
										<b>Tools</b> {stats.tools}
										{stats.failures > 0 && <small>({stats.failures} failed)</small>}
									</span>
									<span title="Prompts to the agent, excluding person-to-person chat">
										<b>Turns</b> {stats.turns}
									</span>
									<span>
										<b>Compactions</b> {stats.compactions}
									</span>
								</>
							)
						)}
						<span title="Estimated cost for this conversation, including tool usage">
							{usd.format(usage.cost)}
						</span>
					</>
				)}
			</div>
		</section>
	);
}
