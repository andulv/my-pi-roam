// A provider's card: its mark, name and plan, a way to its Settings (Pi's own sign-in lives there: Sign in again, the
// key, the models), and its quota as its reading tells it: a row per window, the credit and what the key spent, the
// usage credits, the banked resets, the peak-priced hours, when it was read and whether that reading is stale, or the
// provider's error. A reading is never invented: a provider with no source says so, one that can't be read says why,
// and a reading with nothing in it says there's no data.
//
// The card holds the provider's quota itself (holding is reading), so it asks the provider's service only while it shows.

import { Button, Chip } from "@earendil-works/elanor-react";
import { formatNumber, formatTime, type KindName, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import type { ProviderId } from "@earendil-works/pi-roam/v1/providers";
import { useAction, useLinks } from "@earendil-works/pi-roam/v1/web";
import { ProviderMark } from "@earendil-works/pi-roam/v1/web/providers";
import {
	isReading,
	type PeakPricing,
	type Quota,
	type QuotaCredits,
	type QuotaReading,
	type QuotaUnavailable,
} from "./contract.ts";
import { type ProviderQuotaHeld, quotaOf, useProviderQuota } from "./contract.web.ts";
import { peakDay, planWords } from "./format.ts";
import styles from "./quotas.module.css";
import { QuotaWindow } from "./quotas-window.tsx";
import { useSay } from "./say.ts";
import { UsageBar } from "./usage-bar.tsx";

/** A model provider as a list names it: its thing, where it lives, its kind (its mark) and its name. */
export type ProviderRow = {
	readonly thing: ProviderId;
	readonly workspace: WorkspaceId;
	readonly kind: KindName;
	readonly name: string;
};

/** The money formats a card uses: one options object each, so Chord keeps one formatter per currency and language. */
const money = (currency: string): Intl.NumberFormatOptions => ({
	style: "currency",
	currency,
	currencyDisplay: "narrowSymbol",
});

/** The clock's hours, for a span of the day. */
const CLOCK: Intl.DateTimeFormatOptions = { hour: "2-digit", minute: "2-digit" };

/** A provider's card at `now`, holding its quota while it shows. */
export function QuotaCard({
	inUse = false,
	now,
	provider,
}: {
	readonly inUse?: boolean;
	readonly now: number;
	readonly provider: ProviderRow;
}) {
	const links = useLinks();
	const t = useSay();
	const hold = useProviderQuota(provider.thing);
	const quota = quotaOf(hold);
	const plan = quota !== undefined && isReading(quota) ? quota.plan : null;
	return (
		<section aria-label={provider.name} className={styles.card} data-quotas-card={provider.thing}>
			<div className={styles.head}>
				<ProviderMark kind={provider.kind} name={provider.name} />
				<span className={styles.title}>{provider.name}</span>
				{inUse ? (
					<Chip.Root density="compact" variant="soft">
						<Chip.Label>{t("inUseShort")}</Chip.Label>
					</Chip.Root>
				) : null}
				{plan === null ? null : (
					<Chip.Root density="compact" title={t("planDetail", plan.id, plan.detail)} variant="soft">
						<Chip.Label>{planWords(plan.id)}</Chip.Label>
					</Chip.Root>
				)}
				<Button
					density="compact"
					hierarchy="tertiary"
					onClick={() =>
						links.open(
							{ kind: "thing", workspace: provider.workspace, thing: provider.thing },
							{ kind: "settings" },
						)
					}
				>
					{t("settings")}
				</Button>
			</div>
			<Body hold={hold} now={now} quota={quota} />
		</section>
	);
}

/** The body by what the hold says: nothing while it loads, why when it can't, the reading when it has one. */
function Body({
	hold,
	now,
	quota,
}: {
	readonly hold: ReturnType<typeof useProviderQuota>;
	readonly now: number;
	readonly quota: Quota | undefined;
}) {
	const t = useSay();
	if (hold.kind === "loading") return null;
	if (hold.kind !== "ready") return <p className={styles.quiet}>{t("notAvailable")}</p>;
	if (quota === null) return <p className={styles.quiet}>{t("noSource")}</p>;
	if (quota === undefined) return null;
	if (!isReading(quota)) return <Unavailable why={quota} />;
	return <Reading now={now} reading={quota} held={hold.held} />;
}

/** Why a provider's quota can't be read, in the words of its reason. */
function Unavailable({ why }: { readonly why: QuotaUnavailable }) {
	const t = useSay();
	const words = t(
		why.why === "api_key"
			? "unavailableApiKey"
			: why.why === "configured"
				? "unavailableConfigured"
				: "unavailableNotReadable",
	);
	return (
		<div className={styles.window}>
			<p className={styles.quiet}>{words}</p>
			{why.detail === undefined ? null : <p className={styles.note}>{why.detail}</p>}
		</div>
	);
}

/** A reading: its windows, credits, spend, resets and peak hours; when it was read; its failure, if any; a refresh. */
function Reading({
	held,
	now,
	reading,
}: {
	readonly held: ProviderQuotaHeld;
	readonly now: number;
	readonly reading: QuotaReading;
}) {
	const t = useSay();
	const action = useAction(held);
	const nothing = reading.windows.length === 0 && reading.credits === null && reading.error === null;
	return (
		<>
			{reading.windows.map((window) => (
				<QuotaWindow key={`${window.period}:${window.label}`} now={now} window={window} />
			))}
			{reading.credits === null ? null : <Credits credits={reading.credits} />}
			{reading.spend === null ? null : (
				<div className={styles.fact}>
					<span>
						{t("spendTitle")}
						{reading.spend.enabled ? "" : ` (${t("spendOff")})`}
					</span>
					<b>{t("spendUsed", formatNumber(reading.spend.used, money(reading.spend.currency)))}</b>
				</div>
			)}
			{reading.resets === null ? null : <Resets resets={reading.resets} />}
			{reading.peakPricing === undefined ? null : <Peak now={now} peak={reading.peakPricing} />}
			{nothing ? <p className={styles.quiet}>{t("noData")}</p> : null}
			<div className={styles.fact}>
				<span className={reading.error === null ? styles.note : styles.stale}>
					{reading.error === null ? t("readAt", reading.readAt) : `${t("stale")} · ${t("asOf", reading.readAt)}`}
				</span>
				<Button
					density="compact"
					disabled={action.pending}
					hierarchy="tertiary"
					onClick={() => action.run((ctx) => held.plain.refresh({}, ctx))}
				>
					{t("refresh")}
				</Button>
			</div>
			{action.error === undefined ? null : <output className={styles.error}>{action.error}</output>}
			{reading.error === null ? null : <output className={styles.error}>{reading.error}</output>}
		</>
	);
}

/** The prepaid credit: what's left of the total with a bar of the share used, the key's spend, and the key's own limit when it has one. */
function Credits({ credits }: { readonly credits: QuotaCredits }) {
	const t = useSay();
	const left = formatNumber(credits.remaining, money(credits.currency));
	const total = formatNumber(credits.total, money(credits.currency));
	const spent = (
		[
			["spentToday", credits.spentToday],
			["spentThisWeek", credits.spentThisWeek],
			["spentThisMonth", credits.spentThisMonth],
		] as const
	).flatMap(([key, amount]) => (amount === undefined ? [] : [t(key, formatNumber(amount, money(credits.currency)))]));
	const keyLimit = credits.keyLimit;
	return (
		<>
			<div className={styles.window}>
				<div className={styles.windowHead}>
					<span className={styles.label}>{t("creditsTitle")}</span>
					<b className={credits.remaining <= 0 ? `${styles.value} ${styles.valueHigh}` : styles.value}>
						{t("creditsLeft", left, total)}
					</b>
				</div>
				<UsageBar
					elapsed={undefined}
					label={t("creditsLeft", left, total)}
					pace={undefined}
					used={shareUsed(credits.total, credits.total - credits.remaining)}
				/>
				{spent.length === 0 ? null : (
					<p className={styles.note}>
						{t("spent")} · {spent.join(" · ")}
					</p>
				)}
			</div>
			{keyLimit === undefined ? null : (
				<div className={styles.window}>
					<div className={styles.windowHead}>
						<span className={styles.label}>{t("keyLimitTitle")}</span>
						<b className={styles.value}>
							{t(
								"creditsLeft",
								formatNumber(keyLimit.remaining, money(credits.currency)),
								formatNumber(keyLimit.limit, money(credits.currency)),
							)}
						</b>
					</div>
					<UsageBar
						elapsed={undefined}
						label={t("keyLimitTitle")}
						pace={undefined}
						used={shareUsed(keyLimit.limit, keyLimit.limit - keyLimit.remaining)}
					/>
				</div>
			)}
		</>
	);
}

/** The share of `total` that `used` is: all of it without a total, else 0 to 1. */
function shareUsed(total: number, used: number): number {
	return total <= 0 ? 1 : Math.min(1, Math.max(0, used / total));
}

/** The banked resets: how many are available and when the soonest expires, then each grant's label and expiry. */
function Resets({ resets }: { readonly resets: NonNullable<QuotaReading["resets"]> }) {
	const t = useSay();
	return (
		<>
			<div className={styles.fact}>
				<span>{t("resetsAvailable", resets.availableCount)}</span>
				{resets.nearestExpiry === undefined ? null : <span>{t("resetExpires", resets.nearestExpiry)}</span>}
			</div>
			{resets.grants === undefined ? null : (
				<ul className={styles.factNote}>
					{resets.grants.map((grant) => (
						<li key={grant.label}>
							{grant.label}
							{grant.expiresAt === undefined ? "" : ` - ${t("resetExpires", grant.expiresAt)}`}
						</li>
					))}
				</ul>
			)}
		</>
	);
}

/** The provider's peak-priced hours on the reader's clock, and whether now is in them. */
function Peak({ now, peak }: { readonly now: number; readonly peak: PeakPricing }) {
	const t = useSay();
	const { spans, inPeak } = peakDay(peak, now, -new Date(now).getTimezoneOffset());
	const window = spans.map(({ from, to }) => `${formatTime(from, CLOCK)}–${formatTime(to, CLOCK)}`).join(" + ");
	return (
		<p className={inPeak ? styles.stale : styles.note}>
			{t("glmPeakNote", window)}
			{inPeak ? ` ${t("glmPeakNow")}.` : ""}
		</p>
	);
}
