// The readings kept on the server, per provider and source: a good one answers for a few minutes, a failed one for one,
// so a card open again and again, or open on several pages, asks the provider's service at most that often. A failure
// answers the last good read's figures at that read's time, for a quarter of an hour at most and a window only until it
// starts again: figures the service no longer vouches for are never told as the account's now. A read under way is
// shared and runs to its end even when its holder lets go, so the next holder gets its answer.
//
// Kept by the server facet (one `Readings` per facet generation, dropped with it at an apply), never in a module.

import type { EpochMs } from "@earendil-works/pi-roam/v1";
import type { QuotaRead } from "./contract.server.ts";
import type { QuotaReading, QuotaUnavailable, QuotaWindow } from "./contract.ts";

/** How long a good reading answers before the service is asked again. */
export const FRESH_MS = 5 * 60_000;

/** How long a failed reading answers: a service that failed is asked again sooner. */
export const RETRY_MS = 60_000;

/** How long a good read's figures answer beside the failures after it: older ones say nothing of the account now. */
export const KEPT_MS = 15 * 60_000;

/** `QuotaReading`'s bounds: a source's parse may give one value off them, and one would fail the whole object's state. */
const MAX_WINDOWS = 50;
const MAX_LABEL = 200;
const MAX_MODEL = 100;
const MAX_GRANTS = 20;
const MAX_ERROR = 500;

/** A reading and when its service was last asked for it: a failure's `readAt` is its figures' time, not the ask's. */
type Kept = { readonly reading: QuotaReading; readonly askedAt: number };

/** The readings of one server facet, by provider and source (`key`). */
export class Readings {
	readonly #now: () => number;
	readonly #kept = new Map<string, Kept>();
	readonly #reading = new Map<string, Promise<QuotaReading>>();

	constructor(now: () => number = Date.now) {
		this.#now = now;
	}

	/**
	 * The reading kept under `key` while it is fresh, else `read`'s, kept from then on; `refresh` asks again whatever was
	 * kept. Callers asking while a read runs share it. A read that fails answers its error, kept a minute, with the last
	 * good read's figures at that read's `readAt`: those not older than `KEPT_MS`, a window only until it starts again.
	 * With none of them left, `readAt` is when the read failed.
	 */
	reading(key: string, read: () => Promise<QuotaRead>, refresh = false): Promise<QuotaReading> {
		const kept = this.#kept.get(key);
		if (
			!refresh &&
			kept !== undefined &&
			this.#now() - kept.askedAt < (kept.reading.error === null ? FRESH_MS : RETRY_MS)
		) {
			return Promise.resolve(kept.reading);
		}
		const running = this.#reading.get(key);
		if (running !== undefined) return running;
		const asking = this.#read(read, refresh ? undefined : kept?.reading).then((reading) => {
			this.#kept.set(key, { reading, askedAt: this.#now() });
			return reading;
		});
		this.#reading.set(key, asking);
		const forget = () => {
			if (this.#reading.get(key) === asking) this.#reading.delete(key);
		};
		void asking.then(forget, forget);
		return asking;
	}

	/** Whether a reading under `key` is fresh enough to answer without asking; `false` for none kept. */
	fresh(key: string): boolean {
		const kept = this.#kept.get(key);
		return kept !== undefined && this.#now() - kept.askedAt < (kept.reading.error === null ? FRESH_MS : RETRY_MS);
	}

	async #read(read: () => Promise<QuotaRead>, kept: QuotaReading | undefined): Promise<QuotaReading> {
		try {
			const answer = await read();
			if (answer.kind === "unavailable") throw new Unavailable(answer.why);
			return checked(answer, this.#now());
		} catch (error) {
			if (error instanceof Unavailable) throw error;
			const words = error instanceof Error ? error.message : String(error);
			const now = this.#now();
			// `kept` is the last good read's, or a failure's carrying that read's figures and time on.
			const { windows, credits, resets, spend, plan, peakPricing } = stillTold(kept, now);
			return {
				windows,
				credits,
				resets,
				spend,
				plan,
				...(peakPricing === undefined ? {} : { peakPricing }),
				readAt: kept !== undefined && (windows.length > 0 || credits !== null) ? kept.readAt : (now as EpochMs),
				error: words.slice(0, MAX_ERROR) || "the quota could not be read",
			};
		}
	}
}

/** A source's "this can't be read" answer, thrown inside so it goes past the failure handling as what it is. */
export class Unavailable extends Error {
	readonly why: QuotaUnavailable;

	constructor(why: QuotaUnavailable) {
		super("unavailable");
		this.why = why;
	}
}

/**
 * `answer` as a `QuotaReading` read now, within the schema's bounds: a share kept to 0 to 1, labels and ids cut to
 * their lengths, a reset time rounded, grants cut to twenty.
 */
export function checked(answer: Extract<QuotaRead, { kind: "reading" }>, now: number): QuotaReading {
	const readAt = now as EpochMs;
	return {
		windows: answer.windows
			.filter((window) => Number.isFinite(share(window)))
			.slice(0, MAX_WINDOWS)
			.map(checkedWindow),
		credits: answer.credits,
		resets:
			answer.resets === null
				? null
				: {
						availableCount: Math.max(0, Math.round(answer.resets.availableCount)),
						...(answer.resets.nearestExpiry === undefined
							? {}
							: { nearestExpiry: Math.round(answer.resets.nearestExpiry) as EpochMs }),
						...(answer.resets.grants === undefined
							? {}
							: {
									grants: answer.resets.grants
										.slice(0, MAX_GRANTS)
										.map((grant) => ({ ...grant, label: grant.label.slice(0, 80) })),
								}),
					},
		spend: answer.spend,
		plan:
			answer.plan === null
				? null
				: {
						id: answer.plan.id.slice(0, 60),
						...(answer.plan.detail === undefined ? {} : { detail: answer.plan.detail.slice(0, 60) }),
					},
		...(answer.peakPricing === null ? {} : { peakPricing: answer.peakPricing }),
		readAt,
		error: null,
	};
}

/** A window's used share as the schema wants it, or `NaN` when it has none. */
function share(window: QuotaWindow): number {
	if (window.used !== undefined) return window.used;
	if (window.count !== undefined && window.count.limit > 0) return window.count.used / window.count.limit;
	return Number.NaN;
}

/** One window within the schema's bounds. */
function checkedWindow({ model, ...window }: QuotaWindow): QuotaWindow {
	return {
		...window,
		label: window.label.slice(0, MAX_LABEL),
		used: window.used === undefined ? undefined : Math.min(1, Math.max(0, window.used)),
		resetsAt: window.resetsAt === null ? null : (Math.round(window.resetsAt) as EpochMs),
		...(model === undefined ? {} : { model: model.slice(0, MAX_MODEL) }),
	};
}

/**
 * What of `kept`'s figures, read at its `readAt`, may still be told at `now`: nothing once they are older than
 * `KEPT_MS`; before that the credits, resets, spend, plan and peak pricing, and each window that hasn't started again
 * since (one that has is at nothing used, or at whatever was spent since: not at what it was).
 */
function stillTold(
	kept: QuotaReading | undefined,
	now: number,
): Pick<QuotaReading, "windows" | "credits" | "resets" | "spend" | "plan" | "peakPricing"> {
	if (kept === undefined || now - kept.readAt >= KEPT_MS)
		return { windows: [], credits: null, resets: null, spend: null, plan: null };
	return {
		windows: kept.windows.filter((window) => window.resetsAt === null || window.resetsAt > now),
		credits: kept.credits,
		resets: kept.resets === undefined ? null : kept.resets,
		spend: kept.spend,
		plan: kept.plan,
		...(kept.peakPricing === undefined ? {} : { peakPricing: kept.peakPricing }),
	};
}
