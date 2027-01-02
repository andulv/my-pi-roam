// The readings the page holds: one shared request for every place that shows them (the pane, the composer's gauge in
// each session's composer, the modal route), asked again every minute while some place shows them and the page is
// visible. The server keeps each provider's reading for as long as it may be reused, so most polls cost nothing.

import { BACKGROUND_CONTEXT, type Context, withAbortSignal } from "@earendil-works/pi-roam/v1";
import type { ProviderId } from "@earendil-works/pi-roam/v1/providers";
import { useHeld } from "@earendil-works/pi-roam/v1/web";
import { useCallback, useEffect, useRef, useState } from "react";
import { type SubscriptionAccount, Subscriptions } from "./contract.ts";

const EMPTY_READ = [] as const;
const POLL_INTERVAL_MS = 60_000;
const CLOCK_INTERVAL_MS = 15_000;
const TIMEOUT_MS = 15_000;

/** What every place that shows the readings gets. */
export type SubscriptionState = {
	readonly accounts: readonly SubscriptionAccount[];
	readonly loading: boolean;
	readonly error: string | undefined;
	readonly now: number;
	readonly refresh: () => void;
};

type StoreSnapshot = {
	readonly accounts: readonly SubscriptionAccount[];
	readonly loading: boolean;
	readonly error: string | undefined;
};

const INITIAL: StoreSnapshot = { accounts: [], loading: false, error: undefined };
let snapshot: StoreSnapshot = INITIAL;
let inflight: AbortController | null = null;
const listeners = new Set<() => void>();

function publish(next: StoreSnapshot): void {
	snapshot = next;
	for (const listener of listeners) listener();
}

/** Asks the server now: `refresh` forces a new reading of every provider; else what it may reuse. */
function load(client: SubscriptionClient, manual: boolean): void {
	if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
	if (inflight !== null) {
		if (!manual) return;
		inflight.abort();
	}
	const controller = new AbortController();
	const timeout = setTimeout(() => controller.abort(), TIMEOUT_MS);
	inflight = controller;
	publish({ ...snapshot, loading: true });
	void client
		.list(manual ? { refresh: true } : {}, withAbortSignal(controller.signal, BACKGROUND_CONTEXT))
		.then(
			(result) => {
				if (controller.signal.aborted) return;
				publish({ accounts: result.accounts, loading: false, error: undefined });
			},
			(err: unknown) => {
				if (controller.signal.aborted && inflight !== controller) return;
				publish({
					// A failed check keeps the last good figures, marked stale, rather than showing nothing.
					accounts: snapshot.accounts.map((account) => (account.usage ? { ...account, stale: true } : account)),
					loading: false,
					error: err instanceof Error ? err.message : "Could not check subscriptions.",
				});
			},
		)
		.finally(() => {
			clearTimeout(timeout);
			if (inflight === controller) {
				inflight = null;
				if (snapshot.loading) publish({ ...snapshot, loading: false });
			}
		});
}

type SubscriptionClient = {
	list(
		args: { refresh?: boolean; providerId?: ProviderId },
		ctx: Context,
	): Promise<{ accounts: SubscriptionAccount[] }>;
};

/**
 * The readings, shared by every place that shows them and asked while `enabled`; `now` is the clock the figures are
 * drawn against, stepping four times a minute while the page is visible.
 */
export function useSubscriptionsData(enabled: boolean): SubscriptionState {
	const hold = useHeld(Subscriptions, enabled ? {} : undefined, EMPTY_READ);
	const client = hold.kind === "ready" ? hold.held.plain : undefined;
	const clientRef = useRef(client);
	clientRef.current = client;
	const ready = client !== undefined;

	const [snap, setSnap] = useState<StoreSnapshot>(() => snapshot);
	const [now, setNow] = useState(Date.now);

	useEffect(() => {
		if (!enabled) return;
		const update = () => {
			setSnap(snapshot);
			setNow(Date.now());
		};
		listeners.add(update);
		setSnap(snapshot);
		return () => {
			listeners.delete(update);
		};
	}, [enabled]);

	useEffect(() => {
		if (!enabled) return;
		const clock = setInterval(() => {
			if (typeof document === "undefined" || document.visibilityState !== "hidden") setNow(Date.now());
		}, CLOCK_INTERVAL_MS);
		return () => clearInterval(clock);
	}, [enabled]);

	useEffect(() => {
		if (!enabled || !ready) return;
		if (snapshot.accounts.length === 0 && !snapshot.loading && clientRef.current !== undefined) {
			load(clientRef.current, false);
		}
		const poll = setInterval(() => {
			if (clientRef.current !== undefined) load(clientRef.current, false);
		}, POLL_INTERVAL_MS);
		const onVisible = () => {
			if (document.visibilityState === "visible" && clientRef.current !== undefined) load(clientRef.current, false);
		};
		document.addEventListener("visibilitychange", onVisible);
		return () => {
			clearInterval(poll);
			document.removeEventListener("visibilitychange", onVisible);
		};
	}, [enabled, ready]);

	const unavailable = hold.kind === "failed" ? hold.error : hold.kind === "unavailable" ? hold.why : snap.error;
	return {
		accounts: snap.accounts,
		loading: snap.loading || (enabled && hold.kind === "loading" && snap.accounts.length === 0),
		error: unavailable,
		now,
		refresh: useCallback(() => {
			if (clientRef.current !== undefined) load(clientRef.current, true);
		}, []),
	};
}
