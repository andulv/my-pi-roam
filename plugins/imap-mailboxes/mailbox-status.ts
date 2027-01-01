import { useAction } from "@earendil-works/pi-roam/v1/web";
import { usePaneShown } from "@earendil-works/pi-roam/v1/web/layout";
import { useCallback, useEffect, useRef, useState } from "react";
import type { Status } from "./contract.ts";
import type { Held } from "./web.tsx";

// The mailbox owns the poll. Readers and editors consume its latest result.
export function useMailboxStatus(held: Held) {
	const { overlap } = useAction(held);
	const shown = usePaneShown();
	const read = held.can.read!;
	const [status, setStatus] = useState<Status>();
	const [pollError, setError] = useState<string>();
	const latest = useRef(0);
	const poll = useCallback(async () => {
		// A manual refresh supersedes any status request still in flight.
		const sequence = ++latest.current;
		const result = await overlap((ctx) => read.status({}, ctx));
		if (sequence !== latest.current) return;
		if (result.kind === "failed") return setError("Could not update mailbox status. Retrying automatically.");
		setStatus(result.value);
		setError(undefined);
	}, [read, overlap]);
	const syncing = !!status?.phase && status.phase !== "Updating";
	const idle = status?.agentDrafts ? 3000 : 15000;
	const interval = status?.syncSoon || (syncing && status.changes.length) ? 600 : status?.phase ? 1800 : idle;
	useEffect(() => {
		// Pause only the UI timer. Server sync and draft saves have their own lifetimes.
		if (!shown) return;
		let active = true;
		let timer: ReturnType<typeof setTimeout>;
		async function repeat() {
			await poll();
			if (active) timer = setTimeout(repeat, interval);
		}
		void repeat();
		return () => {
			active = false;
			clearTimeout(timer);
		};
	}, [shown, poll, interval]);
	return { status, syncing, poll, pollError };
}

// A failed attempt can change draft state even if the last successful sync didn't move.
export function syncStamp(status: Status) {
	return JSON.stringify([status.last, status.attempt, status.error, status.draftFolder]);
}

// Local draft changes invalidate only draft listings, not folders or mail search.
export function draftStamp(status: Status) {
	return JSON.stringify([syncStamp(status), status.agentDrafts, status.draftVersion]);
}
