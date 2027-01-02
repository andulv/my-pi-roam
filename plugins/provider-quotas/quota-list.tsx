// Every model provider of a place the reader is let in on, as cards: what the rail's group, the composer's footer and
// the command's sheet all draw. The list is the things layer's (`useThings` by the `ModelProvider` interface), so a
// provider made anywhere above shows, hidden and disabled ones aside, and a reader sees only what they may read.

import { idOf, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { ModelProvider, type ProviderId } from "@earendil-works/pi-roam/v1/providers";
import { useThings } from "@earendil-works/pi-roam/v1/web";
import { useMinuteClock } from "./clock.ts";
import { type ProviderRow, QuotaCard } from "./quota-card.tsx";
import styles from "./quotas.module.css";
import { useSay } from "./say.ts";

/** A listed row with its home's depth, for the list's order. */
type Listed = ProviderRow & { readonly level: number };

/** The list's order: nearest last (Pi 0, the list's own workspace the deepest), as the things lists are ordered. */
export function nearestLast(rows: readonly Listed[]): readonly ProviderRow[] {
	return [...rows].sort((a, b) => a.level - b.level).map(({ level: _level, ...row }) => row);
}

/** The model providers of `workspace` the reader is let in on and may read, as rows for cards. */
export function useProviderRows(
	workspace: WorkspaceId,
):
	| { readonly kind: "loading" }
	| { readonly kind: "none" }
	| { readonly kind: "ready"; readonly rows: readonly ProviderRow[] } {
	const listed = useThings(workspace, { kind: ModelProvider });
	if (listed.kind !== "ready") return { kind: "loading" };
	const rows = listed.rows.flatMap((row): Listed[] => {
		if (!row.letIn || row.hidden || !row.ticks.includes("read")) return [];
		const thing = idOf(ModelProvider, row);
		return thing === undefined
			? []
			: [{ thing, workspace: row.from ?? workspace, kind: row.kind, name: row.name, level: row.level }];
	});
	if (rows.length === 0) return { kind: "none" };
	return { kind: "ready", rows: nearestLast(rows) };
}

/** Every provider of `workspace` as a card, `first` (the one the session's model uses) at the top; or the one line that says there are none. */
export function QuotaList({ first, workspace }: { readonly workspace: WorkspaceId; readonly first?: ProviderId }) {
	const t = useSay();
	const now = useMinuteClock();
	const listed = useProviderRows(workspace);
	if (listed.kind === "loading") return null;
	if (listed.kind === "none") return <p className={styles.quiet}>{t("nothingHere")}</p>;
	const rows =
		first === undefined
			? listed.rows
			: [...listed.rows].sort((a, b) => Number(b.thing === first) - Number(a.thing === first));
	return (
		<div className={styles.list} data-quotas-list="">
			{rows.map((row) => (
				<QuotaCard inUse={row.thing === first} key={row.thing} now={now} provider={row} />
			))}
		</div>
	);
}
