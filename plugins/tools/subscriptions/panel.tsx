// The Subscriptions panel: one card per provider, each with its windows as rows (the figures on the first line, the bar
// with its reset time on the next), so every provider's quota is read at a glance. The session's side pane, the modal
// route and the composer's popover show it.

import { Chip, IconButton, Meter } from "@earendil-works/elanor-react";
import type { KindName } from "@earendil-works/pi-roam/v1";
import type { ProviderId } from "@earendil-works/pi-roam/v1/providers";
import {
	ChevronRightIcon,
	DockToRightIcon,
	ErrorLine,
	RefreshIcon,
	RestartAltIcon,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { ProviderMark } from "@earendil-works/pi-roam/v1/web/providers";
import { type ReactNode, useId, useMemo } from "react";
import type { ReportedAllowance, SubscriptionAccount, SubscriptionUsage, UsageWindow } from "./contract.ts";
import {
	accountChip,
	describeWindow,
	formatCheckedAt,
	formatCount,
	formatMoney,
	formatNowLine,
	formatPercent,
	meterSemantic,
	PROVIDER_META,
	shownWindows,
	type WindowView,
} from "./figure.ts";
import { LoadingStatus } from "./loading-status.tsx";
import { messages } from "./messages.ts";
import styles from "./subscriptions.module.css";

/** What the panel reads: the accounts as the server answers them, and the clock the figures are drawn against. */
export type SubscriptionState = {
	readonly accounts: readonly SubscriptionAccount[];
	readonly loading: boolean;
	readonly error: string | undefined;
	readonly now: number;
	readonly refresh: () => void;
};

type FactPair = readonly [label: string, value: string];

/** The allowance a window counts against, by the feature it meters (Copilot's quotas, Codex's credits). */
function allowanceOf(usage: SubscriptionUsage | null, window: UsageWindow): ReportedAllowance | undefined {
	return usage?.allowances?.find((entry) => entry.quotaId === window.meteredFeature);
}

/** A provider's own notes and what the reading carries besides its windows, each one line. */
export function accountFacts(account: SubscriptionAccount): FactPair[] {
	const usage = account.usage;
	if (!usage) return [];
	const facts: FactPair[] = usage.details?.map(({ label, value }) => [label, value] as const) ?? [];
	const windows = usage.windows;
	if (usage.credits?.unlimited) facts.push(["Credits", "Unlimited"]);
	else if (usage.credits?.balance != null) facts.push(["Credits", usage.credits.balance]);
	if (usage.resets) facts.push(["Resets banked", formatCount(usage.resets.available)]);
	const balance = usage.balance;
	if (balance) facts.push(["Available credit", formatMoney(balance.currency, balance.available)]);
	if (balance && balance.monthSpend !== null) {
		facts.push(["Spent this month", formatMoney(balance.currency, balance.monthSpend)]);
	}
	if (usage.limitReached) facts.push(["Status", "Limit reached"]);
	// A detail that repeats a window's own count (Z.AI's web searches) is the row's, not a line of its own.
	return facts.filter(([label]) => !windows.some((window) => window.limitName === label));
}

/** An allowance in a few words: what is left of what, and whether it is unlimited. */
function allowanceText(quota: ReportedAllowance): string {
	if (quota.unlimited) return "Unlimited";
	const parts: string[] = [];
	if (quota.remaining !== null && quota.entitlement !== null && quota.entitlement > 0) {
		parts.push(
			`${formatCount(quota.remaining)} / ${formatCount(quota.entitlement)}${quota.unit === "unknown" ? "" : ` ${quota.unit}`}`,
		);
	} else if (quota.remainingPercent !== null) {
		parts.push(`${formatPercent(quota.remainingPercent)} left`);
	} else {
		parts.push("Not reported");
	}
	if (quota.creditsUsed !== null) parts.push(`${formatCount(quota.creditsUsed)} used`);
	return parts.join(" · ");
}

/** Elanor's meter with the period's tick: the fill is the share used, coloured by its pace; the tick, the time elapsed. */
export function QuotaBar({ view }: { readonly view: WindowView }) {
	return (
		<Meter.Root
			aria-label={`${view.label}: ${view.value}`}
			className={styles.meter}
			semantic={meterSemantic(view.pace)}
			title={view.tooltip}
			value={view.used}
		>
			<Meter.Track className={styles.track} style={view.style}>
				<Meter.Indicator />
				{view.elapsed !== null ? <span aria-hidden="true" className={styles.tick} /> : null}
			</Meter.Track>
		</Meter.Root>
	);
}

/** A window in a ring, for a card's heading: the share used, in its pace's colour. */
export function RingGauge({ view }: { readonly view: WindowView }) {
	return (
		<span aria-label={view.tooltip} className={styles.ring} role="img" style={view.style} title={view.tooltip}>
			{view.short}
		</span>
	);
}

/** One window: its figures on the first line, its bar and reset time on the next, and a note only when it matters. */
export function WindowRow({ view }: { readonly view: WindowView }) {
	return (
		<div className={styles.row} data-pace={view.pace ?? undefined} data-subscription-window={view.window.limitName}>
			<div className={styles.rowCopy}>
				<span className={styles.rowLabel}>{view.label}</span>
				<span className={styles.rowValue} style={view.style}>
					{view.value}
				</span>
			</div>
			<div className={styles.barLine}>
				<QuotaBar view={view} />
				<span className={styles.reset} title={view.resetLong ? `Resets ${view.resetLong}` : undefined}>
					<RestartAltIcon size={12} />
					{view.resetShort}
				</span>
			</div>
			{view.note ? <p className={styles.note}>{view.note}</p> : null}
		</div>
	);
}

function FactList({ entries }: { readonly entries: readonly FactPair[] }) {
	if (entries.length === 0) return null;
	return (
		<dl className={styles.facts}>
			{entries.map(([label, value]) => (
				<div key={label}>
					<dt>{label}</dt>
					<dd>{value}</dd>
				</div>
			))}
		</dl>
	);
}

export function ChatGPTUsageLink() {
	return (
		<a className={styles.link} href="https://chatgpt.com/settings/usage" rel="noopener noreferrer" target="_blank">
			ChatGPT usage for the account signed in to this browser ↗
		</a>
	);
}

type CardProps = {
	readonly account: SubscriptionAccount;
	readonly now: number;
	/** How many models the session may use of this provider, when the page knows. */
	readonly models?: number | undefined;
	readonly open: boolean;
	/** Folds and unfolds the card; without it the heading is not a control. */
	readonly onToggle?: (() => void) | undefined;
	/** The provider of the conversation's model: named so, and never folded by the panel. */
	readonly active?: boolean | undefined;
	readonly footer?: ReactNode;
	/** A popover's card is tight: no rules between its rows. */
	readonly density?: "pane" | "popover";
};

function CardTitle({
	kind,
	models,
	name,
	provider,
	foldable,
}: {
	readonly kind: KindName;
	readonly models: number | undefined;
	readonly name: string;
	readonly provider: string;
	readonly foldable: boolean;
}) {
	const { t } = useMessages(messages);
	return (
		<>
			<span className={styles.mark}>
				<ProviderMark kind={kind} name={name} size="18px" />
			</span>
			<span className={styles.titles}>
				<span className={styles.name}>
					{name}
					{foldable ? <ChevronRightIcon className={styles.chevron} size={14} /> : null}
				</span>
				<span className={styles.sub}>
					{provider}
					{models !== undefined ? ` · ${t("modelCount", models)}` : ""}
				</span>
			</span>
		</>
	);
}

/** One provider: its heading (mark, name, how it is paid for, a ring per window) and, open, a row per window. */
export function AccountCard({ account, now, models, open, onToggle, active, footer, density = "pane" }: CardProps) {
	const { t } = useMessages(messages);
	const body = useId();
	const meta = PROVIDER_META[account.provider];
	const markKind = account.thingKind ?? meta[2];
	const chip = accountChip(account);
	const usage = account.usage;
	const windows = usage?.windows ?? [];
	const shown = useMemo(() => shownWindows(windows), [windows]);
	const views = useMemo(
		() => shown.map((window) => describeWindow(window, allowanceOf(usage, window), now)),
		[shown, usage, now],
	);
	const unused = windows.filter((window) => !shown.includes(window));
	const other = usage?.allowances?.filter((entry) => !windows.some((w) => w.meteredFeature === entry.quotaId)) ?? [];
	const facts = accountFacts(account);
	const balance = usage?.balance;
	const name = active ? `${account.accountName}${t("activeSuffix")}` : account.accountName;
	const title = (
		<CardTitle
			foldable={onToggle !== undefined}
			kind={markKind}
			models={models}
			name={name}
			provider={account.provider}
		/>
	);

	return (
		<section
			aria-label={account.accountName}
			className={density === "popover" ? `${styles.card} ${styles.cardPopover}` : styles.card}
			data-subscription-account={account.providerId}
			data-subscription-active={active ? "" : undefined}
			data-subscription-provider={account.provider}
		>
			<header className={styles.cardHead} data-subscription-heading="">
				{onToggle ? (
					<button
						aria-controls={open ? body : undefined}
						aria-expanded={open}
						className={styles.toggle}
						onClick={onToggle}
						type="button"
					>
						{title}
					</button>
				) : (
					<div className={styles.toggle}>{title}</div>
				)}
				<Chip.Root density="compact" title={chip.title} variant="soft">
					<Chip.Label>{chip.text}</Chip.Label>
				</Chip.Root>
				<span className={styles.rings}>
					{views.slice(0, 3).map((view) => (
						<RingGauge key={`${view.window.limitName}-${view.window.durationSeconds}`} view={view} />
					))}
					{views.length === 0 && balance ? (
						<span className={styles.balance}>{formatMoney(balance.currency, balance.available)}</span>
					) : null}
					{views.length === 0 && !balance && account.error ? (
						<span className={styles.balance}>{account.stale ? t("stale") : t("unavailable")}</span>
					) : null}
				</span>
			</header>
			{open ? (
				<div className={styles.cardBody} id={body}>
					{account.stale ? <p className={styles.stale}>{t("staleReading")}</p> : null}
					{account.provider === "openai" && !account.error ? <ChatGPTUsageLink /> : null}
					{account.error ? <p className={styles.error}>{account.error}</p> : null}
					{views.map((view) => (
						<WindowRow key={windowKey(view.window)} view={view} />
					))}
					<FactList entries={facts} />
					{unused.length > 0 ? (
						<details className={styles.fold}>
							<summary>
								<ChevronRightIcon size={14} />
								{t("unusedLimits", unused.length)}
							</summary>
							{unused.map((window) => (
								<WindowRow
									key={windowKey(window)}
									view={describeWindow(window, allowanceOf(usage, window), now)}
								/>
							))}
						</details>
					) : null}
					{other.length > 0 ? (
						<details className={styles.fold}>
							<summary>
								<ChevronRightIcon size={14} />
								{t("otherAllowances")}
							</summary>
							<dl className={styles.facts}>
								{other.map((quota) => (
									<div key={quota.quotaId}>
										<dt>{quota.label}</dt>
										<dd>{allowanceText(quota)}</dd>
									</div>
								))}
							</dl>
						</details>
					) : null}
					{usage && windows.length === 0 && facts.length === 0 && other.length === 0 ? (
						<p className={styles.note}>{t("noMetered")}</p>
					) : null}
					{footer}
				</div>
			) : null}
		</section>
	);
}

function windowKey(window: UsageWindow): string {
	return `${window.limitName}-${window.durationSeconds}-${window.meteredFeature}`;
}

const NO_MODELS: ReadonlyMap<ProviderId, number> = new Map();

type PanelProps = {
	readonly state: SubscriptionState;
	/** The heading, where the panel is a screen of its own (the modal route's title); a pane is named by its tab. */
	readonly heading?: ReactNode;
	/** The provider of the conversation's model: its card is marked and never folded. */
	readonly activeProviderId?: ProviderId | undefined;
	readonly models?: ReadonlyMap<ProviderId, number> | undefined;
	/** The folded cards; a card is open unless folded. */
	readonly folded?: readonly ProviderId[];
	readonly onFold?: ((providerId: ProviderId) => void) | undefined;
	/** An action before the refresh: what sends the figures to the agent (the pane's). */
	readonly actions?: ReactNode;
	/** A control after the refresh (the modal route's close). */
	readonly trailing?: ReactNode;
};

/** Every provider's card under a heading with when the readings were checked and the actions over them. */
export function SubscriptionsPanel({
	state,
	heading,
	activeProviderId,
	models = NO_MODELS,
	folded = [],
	onFold,
	actions,
	trailing,
}: PanelProps) {
	const { t } = useMessages(messages);
	const { accounts, loading, error, now } = state;
	const checked = accounts.flatMap((account) => {
		const at = account.usage ? Date.parse(account.usage.checkedAt) : Number.NaN;
		return Number.isFinite(at) ? [at] : [];
	});
	const latest = checked.length > 0 ? Math.max(...checked) : null;
	const subtitle = loading
		? t("checking")
		: latest !== null
			? t("checked", accounts.length, formatCheckedAt(latest, now))
			: error
				? t("unavailable")
				: "";
	const metered = accounts.some((account) => (account.usage?.windows.length ?? 0) > 0);

	return (
		<div className={styles.panel} data-subscriptions-panel="">
			<header className={styles.toolbar}>
				<div className={styles.toolbarStart}>
					{heading}
					<span className={styles.aside} data-subscriptions-status="">
						{subtitle}
					</span>
				</div>
				<div className={styles.actions}>
					{actions}
					<IconButton
						aria-label={t("refreshLabel")}
						data-subscriptions-refresh=""
						density="compact"
						disabled={loading}
						hierarchy="tertiary"
						onClick={state.refresh}
						title={t("refreshLabel")}
					>
						<RefreshIcon />
					</IconButton>
					{trailing}
				</div>
			</header>
			<div aria-busy={loading} className={styles.body} data-subscriptions-stack="">
				{error ? <ErrorLine text={t("couldNotCheck")} /> : null}
				{accounts.length === 0 && loading ? (
					<LoadingStatus className={styles.empty} label={t("checkingAccounts")} />
				) : null}
				{accounts.map((account) => {
					const active = account.providerId === activeProviderId;
					return (
						<AccountCard
							account={account}
							active={active}
							key={account.providerId}
							models={models.get(account.providerId)}
							now={now}
							onToggle={onFold === undefined || active ? undefined : () => onFold(account.providerId)}
							open={active || !folded.includes(account.providerId)}
						/>
					);
				})}
				{accounts.length === 0 && !loading ? <p className={styles.empty}>{t("noAccounts")}</p> : null}
				{metered ? (
					<p className={styles.legend}>
						<span>
							<i className={styles.legendUsed} />
							{t("legendUsed")}
						</span>
						<span>
							<i className={styles.legendTick} />
							{t("legendElapsed")}
						</span>
						<span>
							<i className={styles.legendCaution} />
							{t("legendCaution")}
						</span>
						<span>
							<i className={styles.legendHigh} />
							{t("legendHigh")}
						</span>
					</p>
				) : null}
				{accounts.length > 0 ? <p className={styles.now}>{t("nowLine", formatNowLine(now))}</p> : null}
			</div>
		</div>
	);
}

/** Opens the panel beside the conversation: the composer's popover's button. */
export function OpenInSidebarButton({ onClick }: { readonly onClick: () => void }) {
	const { t } = useMessages(messages);
	return (
		<button className={styles.openPane} onClick={onClick} type="button">
			<DockToRightIcon size={16} />
			{t("openInSidebar")}
		</button>
	);
}
