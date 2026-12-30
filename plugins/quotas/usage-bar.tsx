// A usage bar: Elanor's meter, filled to the share used, with a mark where the period has got to. A time-bounded window
// fills through the pace's bands (green within pace, yellow near it, red well past it), the stops placed where the bands
// fall inside the fill; a window whose period can't be placed fills in the UI's own colour. Its words for assistive
// technology say the share used and, with a period, how much of it has elapsed and the pace.

import { Meter } from "@earendil-works/elanor-react";
import { type Pace, paceBands, paceKey } from "./format.ts";
import styles from "./quotas.module.css";
import { useSay } from "./say.ts";

/** A bar of one window: `used` as 0 to 1, `elapsed` as 0 to 1 when the period can be placed, and the pace then. */
export function UsageBar({
	elapsed,
	label,
	pace,
	used,
}: {
	readonly elapsed: number | undefined;
	readonly label: string;
	readonly pace: Pace | undefined;
	readonly used: number;
}) {
	const t = useSay();
	const bounded = Math.min(1, Math.max(0, used));
	const period = elapsed === undefined ? undefined : Math.min(1, Math.max(0, elapsed));
	const usedWords = t("usedPercent", bounded * 100);
	const words =
		period === undefined
			? t("barLabel", label, usedWords)
			: `${t("barElapsed", label, period * 100, usedWords)}${pace === undefined ? "" : t("barPace", t(paceKey(pace)))}`;
	return (
		<Meter.Root aria-label={words} className={styles.meter} render={<span />} value={bounded * 100}>
			<Meter.Track className={styles.track} render={<span />}>
				<Meter.Indicator className={styles.fill} render={<span />} style={fillStyle(bounded, pace, period)} />
				{period === undefined ? null : (
					<span aria-hidden="true" className={styles.elapsed} style={{ insetInlineStart: `${period * 100}%` }} />
				)}
			</Meter.Track>
		</Meter.Root>
	);
}

/**
 * The fill's background: flat within pace (the UI's positive fill), the bands' gradient otherwise, their stops placed
 * where the bands fall inside the fill (the fill is `used` wide, so a band at `b` of the window sits at `b / used` of
 * the fill); nothing to paint for an empty fill.
 */
function fillStyle(
	used: number,
	pace: Pace | undefined,
	period: number | undefined,
): { background?: string } | undefined {
	if (used <= 0) return undefined;
	if (pace === undefined || period === undefined || pace === "on-track") return undefined;
	const bands = paceBands(period);
	const onTrackStop = Math.min(100, (bands.onTrackLimit / used) * 100);
	const cautionStop = Math.min(100, (bands.cautionLimit / used) * 100);
	return {
		background: `linear-gradient(to right, var(--semantic-color-background-fill-primary-positive) 0 ${onTrackStop}%, var(--semantic-color-background-fill-primary-warning) ${onTrackStop}% ${cautionStop}%, var(--semantic-color-background-fill-primary-negative) ${cautionStop}% 100%)`,
	};
}
