// The compact line a rail row and the composer's footer show for a provider: its binding window as "5h 1%" with the
// weekly one beside it ("5h 1% · 7d 1%") over a tiny meter, or its credit left ("$99 left"). A reading with an error
// shows its figures in the warning colour (a stale reading is still more use than an empty line); a provider with no
// reading shows nothing. One hold per line: holding is reading.

import { formatNumber } from "@earendil-works/pi-roam/v1";
import type { ProviderId } from "@earendil-works/pi-roam/v1/providers";
import { isReading, primaryWindow, shareOf } from "./contract.ts";
import { quotaOf, useProviderQuota } from "./contract.web.ts";
import { paceOf, periodKey } from "./format.ts";
import styles from "./quotas.module.css";
import { useSay } from "./say.ts";

/** Provider `provider`'s line at `now`, or `null` while it has nothing to say; `className` is added to its root. */
export function QuotaLine({
	className,
	now,
	provider,
}: {
	readonly className?: string;
	readonly now: number;
	readonly provider: ProviderId;
}) {
	const t = useSay();
	const hold = useProviderQuota(provider);
	const quota = quotaOf(hold);
	if (hold.kind !== "ready" || quota === undefined || quota === null || !isReading(quota)) return null;
	const primary = primaryWindow(quota);
	const words = quota.windows.flatMap((window): string[] => {
		// The five-hour and the weekly windows both, as the rail shows them; a monthly or counted one only when it is the primary.
		const shown =
			window.period === "five_hours" ||
			window.period === "week" ||
			(primary.kind === "window" && primary.window === window);
		return shown ? [t("footerWindow", t(periodKey(window.period)), shareOf(window) * 100)] : [];
	});
	const credit =
		primary.kind === "credits"
			? t(
					"creditsLeft",
					formatNumber(primary.credits.remaining, whole(primary.credits.currency)),
					formatNumber(primary.credits.total, whole(primary.credits.currency)),
				)
			: undefined;
	const text = words.length > 0 ? words.join(" · ") : credit;
	if (text === undefined) return null;
	const binding = primary.kind === "window" ? primary.window : undefined;
	const pace = binding === undefined ? undefined : paceOf(binding, now);
	const stale = quota.error !== null;
	const tone = pace === "high" ? styles.lineHigh : pace === "caution" || stale ? styles.lineCaution : undefined;
	return (
		<span
			className={`${styles.line}${className === undefined ? "" : ` ${className}`}${tone === undefined ? "" : ` ${tone}`}`}
			data-quotas-line=""
		>
			{binding === undefined ? null : (
				<span aria-hidden="true" className={styles.lineMeter}>
					<span className={styles.lineTrack}>
						<span
							style={{
								inlineSize: `${Math.min(1, Math.max(0, shareOf(binding))) * 100}%`,
								background: "currentColor",
							}}
						/>
					</span>
				</span>
			)}
			{text}
			{binding === undefined || binding.resetsAt === null ? "" : ` · ${t("resetShort", binding.resetsAt)}`}
		</span>
	);
}

/** Money in whole units for a narrow line ("$99", "$110"). */
function whole(currency: string): Intl.NumberFormatOptions {
	return { style: "currency", currency, currencyDisplay: "narrowSymbol", maximumFractionDigits: 0 };
}
