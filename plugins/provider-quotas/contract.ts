// The quota format every host may read: how much of a model provider's allowance is used (`QuotaReading`), why a
// provider's can't be read at all (`QuotaUnavailable`), and the object a page holds for one provider's
// (`ProviderQuota`). Data only, plus the rules a reader shares: which window stands for a provider (`primaryWindow`)
// and how much of a window has elapsed (`periodProgress`). Every facet imports it; another repository would import it
// through npm (`package.json`'s `exports`), as a copy Chord binds by name and version, never by the object.
//
// Nothing here invents a missing limit: a window the provider didn't tell of is absent, never at zero, and an absent
// reset time is `null`, not a guess. A reading's figures are the service's words for them at `readAt`.

import {
	arr,
	bool,
	EpochMs,
	int,
	method,
	nul,
	num,
	obj,
	oneOf,
	opt,
	Server,
	type Static,
	str,
	union,
} from "@earendil-works/pi-roam/v1";
import { ProviderId, SignInMethod } from "@earendil-works/pi-roam/v1/providers";
import { quotasPlugin } from "./plugin.ts";

/** How long a window runs before it starts again. */
export const QuotaPeriod = oneOf("five_hours", "week", "month");

/** How long a window runs before it starts again (see `QuotaPeriod`). */
export type QuotaPeriod = Static<typeof QuotaPeriod>;

/** A number of the units a provider counts (web searches, premium interactions): never negative, never infinite. */
const Count = num({ min: 0 });

/**
 * One limit of a provider: what the provider calls it (`label`: "Weekly limit", "Weekly limit · Opus", "Monthly web
 * searches"), how long it runs (`period`), how much is used, when it starts again and what it is for.
 *
 * How much is used is one of two shapes, by what the provider reports: a share of the window (`used`, 0 to 1) for a
 * percentage window, or a count (`count`: `used` of `limit`) for one the provider counts. A provider giving neither is
 * not listed. `resetsAt` is epoch ms, `null` when the provider doesn't say; `started` is `false` only when the provider
 * explicitly says the window hasn't begun (an unused five-hour period), and is left out otherwise. `model` names the
 * model family a window is for ("opus"), none being the whole account; `allowanceOfWeekly` a scoped window's share of
 * the account's weekly limit in percent, when the provider states one; `limited` that the provider says the limit is
 * reached, whatever the share says.
 */
export const QuotaWindow = obj({
	label: str({ max: 200 }),
	period: QuotaPeriod,
	used: opt(num({ min: 0, max: 1 })),
	count: opt(obj({ used: Count, limit: num({ min: 0 }) })),
	resetsAt: union([EpochMs, nul()]),
	started: opt(bool()),
	model: opt(str({ max: 100 })),
	allowanceOfWeekly: opt(num({ min: 0, max: 100 })),
	limited: opt(bool()),
});

/** One limit of a provider (see `QuotaWindow`). */
export type QuotaWindow = Static<typeof QuotaWindow>;

/** A spending limit of one key, when the provider lets a key have one. */
export const KeyLimit = obj({ limit: num({ min: 0 }), remaining: num({ min: 0 }) });

/** A spending limit of one key (see `KeyLimit`). */
export type KeyLimit = Static<typeof KeyLimit>;

/**
 * What an account has prepaid to spend (OpenRouter's credit): `remaining` of `total`, in `currency` (an ISO code), and
 * what the key spent today, this week and this month when the provider tells.
 */
export const QuotaCredits = obj({
	remaining: num({ min: 0 }),
	total: num({ min: 0 }),
	currency: str({ max: 16 }),
	spentToday: opt(Count),
	spentThisWeek: opt(Count),
	spentThisMonth: opt(Count),
	keyLimit: opt(KeyLimit),
});

/** What an account has prepaid to spend (see `QuotaCredits`). */
export type QuotaCredits = Static<typeof QuotaCredits>;

/** What an account has spent of usage credits a provider bills after the plan (Anthropic's): `enabled` says whether it has them. */
export const QuotaSpend = obj({ enabled: bool(), used: num({ min: 0 }), currency: str({ max: 16 }) });

/** What an account has spent of usage credits a provider bills after the plan (see `QuotaSpend`). */
export type QuotaSpend = Static<typeof QuotaSpend>;

/** One banked reset a provider granted: its label and when it expires. */
export const QuotaResetGrant = obj({ label: str({ max: 80 }), expiresAt: opt(EpochMs) });

/** One banked reset a provider granted (see `QuotaResetGrant`). */
export type QuotaResetGrant = Static<typeof QuotaResetGrant>;

/**
 * Banked resets a provider granted the account: how many are available, when the soonest expires, and each grant's
 * label when the provider lists them. Shown for what they are: redeeming one is the provider's own (claude.ai, the
 * ChatGPT app), so nothing here redeems.
 */
export const QuotaResets = obj({
	availableCount: int({ min: 0 }),
	nearestExpiry: opt(EpochMs),
	grants: opt(arr(QuotaResetGrant, { max: 20 })),
});

/** Banked resets a provider granted (see `QuotaResets`). */
export type QuotaResets = Static<typeof QuotaResets>;

/** The plan an account is on, as the provider spells it (`id`: "plus", "claude_pro", "pro"), with a second identifier when the provider gives one (`detail`). */
export const QuotaPlan = obj({ id: str({ max: 60 }), detail: opt(str({ max: 60 })) });

/** The plan an account is on (see `QuotaPlan`). */
export type QuotaPlan = Static<typeof QuotaPlan>;

/**
 * When a provider prices usage at a multiple during some hours: from `utcStartHour` for `hours`, on the weekdays of the
 * provider's clock (`tzOffsetMinutes` east of UTC; Z.AI's is UTC+8) or every day, counted at `factor` times (Z.AI's ×3 on
 * weekdays 14:00–18:00). The page says the hours in the reader's local time, and marks a window in them now.
 */
export const PeakPricing = obj({
	utcStartHour: int({ min: 0, max: 23 }),
	hours: int({ min: 1, max: 24 }),
	weekdaysOnly: bool(),
	tzOffsetMinutes: int({ min: -840, max: 840 }),
	factor: num({ min: 1 }),
});

/** A provider's peak pricing (see `PeakPricing`). */
export type PeakPricing = Static<typeof PeakPricing>;

/**
 * A provider's quota as its service told it at `readAt` (epoch ms): its windows, its credits (`null`: none), its banked
 * resets (`null`: none), its spend, its plan (`null`: none told) and, when the last read failed, why (`error`).
 *
 * With an `error` the windows, credits, resets and plan are the last good read's and `readAt` that read's time, not the
 * failure's: the core keeps them so for a quarter of an hour at most, a window only until its `resetsAt` (one that
 * started again since is not what it was), so figures the service no longer vouches for are never told as the
 * account's now. With none of them left, `windows` is empty and `readAt` the failure's time.
 */
export const QuotaReading = obj({
	windows: arr(QuotaWindow, { max: 50 }),
	credits: union([QuotaCredits, nul()]),
	resets: union([QuotaResets, nul()]),
	spend: union([QuotaSpend, nul()]),
	plan: union([QuotaPlan, nul()]),
	peakPricing: opt(PeakPricing),
	readAt: EpochMs,
	error: union([str({ max: 500 }), nul()]),
});

/** A provider's quota as its service told it (see `QuotaReading`). */
export type QuotaReading = Static<typeof QuotaReading>;

/**
 * Why a provider's quota can't be read at all: `api_key` (the provider's limits belong to a subscription, and this
 * sign-in is an API key's: nothing to ask), `not_readable` (the provider has quotas, but Pi's sign-in doesn't reach
 * them: GitHub Copilot's monthly quota wants the GitHub sign-in itself, which a model provider's `authorize` never
 * gives), or `configured` (a provider set up from `models.json`, whose `authorize` answers only for a model's
 * definition). `detail` says more when the source has something worth saying.
 */
export const QuotaUnavailable = obj({
	why: oneOf("api_key", "not_readable", "configured"),
	detail: opt(str({ max: 300 })),
});

/** Why a provider's quota can't be read at all (see `QuotaUnavailable`). */
export type QuotaUnavailable = Static<typeof QuotaUnavailable>;

/** What a provider's quota is: read (`QuotaReading`), known unreadable (`QuotaUnavailable`), or `null` while no source knows its kind of provider. */
export const Quota = union([QuotaReading, QuotaUnavailable, nul()]);

/** What a provider's quota is (see `Quota`). */
export type Quota = Static<typeof Quota>;

/** What everyone let in on a model provider sees of its login, as the card's subtitle says it: its pi-ai provider (`providerType`) and how it signed in (`method`). */
export const ProviderAccount = obj({ providerType: str({ max: 100 }), method: SignInMethod });

/** A model provider's login as the card shows it (see `ProviderAccount`). */
export type ProviderAccount = Static<typeof ProviderAccount>;

/**
 * Model provider `provider`'s quota (Pi's model provider thing, as `ProviderRows.provider` names it), for whoever may
 * read that provider. `quota` is `null` while no source knows its kind of account, and `account` (its pi-ai provider and
 * how it signed in) `null` until its login was read. The quota is read from the provider's service only while someone
 * holds this object, and at most every few minutes per provider however many hold it; with this plugin off the hold
 * waits `not_served`. `refresh` asks the service now, whatever the last read's time.
 */
export const ProviderQuota = quotasPlugin.remote("provider-quota", {
	version: 1,
	params: { provider: ProviderId },
	hostAddress: () => Server(),
	admission: obj({}),
	state: { quota: Quota, account: union([ProviderAccount, nul()]) },
	methods: { refresh: method(obj({}), nul()) },
});

/** Which window stands for a provider in one line, and why a reading has none. */
export type PrimaryWindow =
	| { readonly kind: "window"; readonly window: QuotaWindow }
	| { readonly kind: "credits"; readonly credits: QuotaCredits }
	| { readonly kind: "none" };

/** The periods a line falls back to, one at a time, without a five-hour window: the weekly first, else the monthly. */
const FALLBACK_PERIODS: readonly QuotaPeriod[] = ["week", "month"];

/**
 * The window that stands for `reading` in one line (a rail row, the composer's footer): the most used of its five-hour
 * windows, else of its weekly, else of its monthly; a reading with no window stands by its credits; else none. It looks
 * at the figures only: whether they are the account's now is `error`'s and `readAt`'s to say.
 */
export function primaryWindow(reading: Quota | null | undefined): PrimaryWindow {
	if (reading === null || reading === undefined || !isReading(reading)) return { kind: "none" };
	const windows = reading.windows.filter((window) => window.used !== undefined);
	const window =
		mostUsed(windows.filter((window) => window.period === "five_hours")) ??
		FALLBACK_PERIODS.map((period) => mostUsed(windows.filter((window) => window.period === period))).find(
			(found) => found !== undefined,
		);
	if (window !== undefined) return { kind: "window", window };
	return reading.credits === null ? { kind: "none" } : { kind: "credits", credits: reading.credits };
}

/** Whether `quota` is a reading (not an `Unavailable` nor `null`). */
export function isReading(quota: Quota | null | undefined): quota is QuotaReading {
	return quota !== null && quota !== undefined && "windows" in quota;
}

/** The most used of `windows`; the first of equals. */
function mostUsed(windows: readonly QuotaWindow[]): QuotaWindow | undefined {
	return windows.reduce<QuotaWindow | undefined>(
		(most, window) => (most === undefined || shareOf(window) > shareOf(most) ? window : most),
		undefined,
	);
}

/** A window's used share as 0 to 1: its own, or its count's; a window with neither reads 0. */
export function shareOf(window: QuotaWindow): number {
	if (window.used !== undefined) return window.used;
	if (window.count !== undefined && window.count.limit > 0) return window.count.used / window.count.limit;
	return 0;
}

/** How long each period runs, in ms, for a window the provider gave no reset time. */
const PERIOD_MS: Record<QuotaPeriod, number> = {
	five_hours: 5 * 60 * 60 * 1000,
	week: 7 * 24 * 60 * 60 * 1000,
	month: 30 * 24 * 60 * 60 * 1000,
};

/**
 * How much of `window` has elapsed at `now`, 0 to 1, when its period can be placed: a five-hour or weekly window runs
 * back from its reset time; a monthly one runs from one month before its reset to it (a subscription's cycle, anchored
 * where the provider says it starts again), so a reset on the first of a month measures that calendar month. `undefined`
 * when the window counts rather than scopes (its period is the provider's own), or gives no reset time.
 */
export function periodProgress(window: QuotaWindow, now: number): number | undefined {
	if (window.count !== undefined || window.resetsAt === null) return undefined;
	if (window.period === "month") {
		const start = new Date(window.resetsAt);
		start.setUTCMonth(start.getUTCMonth() - 1);
		const duration = window.resetsAt - start.getTime();
		if (!Number.isFinite(duration) || duration <= 0) return undefined;
		return clamp01((now - start.getTime()) / duration);
	}
	return clamp01(1 - (window.resetsAt - now) / PERIOD_MS[window.period]);
}

/** How long a monthly window runs, in whole days, for the line that says "14.3 of 31 days": a month back from its reset. */
export function monthDays(resetsAt: number): number {
	const start = new Date(resetsAt);
	start.setUTCMonth(start.getUTCMonth() - 1);
	return Math.max(1, Math.round((resetsAt - start.getTime()) / 86_400_000));
}

/** `value` kept to 0 to 1. */
export function clamp01(value: number): number {
	return Math.min(1, Math.max(0, value));
}
