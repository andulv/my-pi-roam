// The plugin on the page: a side entry of a session's area, "Provider Quotas" in its "+" menu beside Files, Changes and
// Terminals, opening as a pane of its own with every provider's card (the provider of the session's model first). Nothing
// of it is in the rail, the command menu or the composer: a person opens the pane where they want it, and the session's
// layout keeps it there. The pane's cards hold what they show, so a provider's service is asked only while the pane
// shows, and at most every few minutes each.

import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import type { ProviderId } from "@earendil-works/pi-roam/v1/providers";
import { MonitoringIcon } from "@earendil-works/pi-roam/v1/web";
import { useSessionAgent } from "@earendil-works/pi-roam/v1/web/sessions";
import { SessionParts, type SidePartProps, sidePart } from "@earendil-works/pi-roam/v1/web/transcript";
import { QuotasPane } from "./contract.web.ts";
import { messages } from "./messages.ts";
import { QuotaList, useProviderRows } from "./quota-list.tsx";
import styles from "./quotas.module.css";
import { useSay } from "./say.ts";

/** What the pane reads of the session's agent thing: its conversations' models and the session's own. */
const MODELS = ["model", "conversations"] as const;

export default defineFacet((_host, self) => {
	self.contribute(Translations, messages.translations);
	self.contribute(SessionParts, [
		sidePart({
			token: QuotasPane,
			title: messages.message("paneTitle"),
			icon: MonitoringIcon,
			component: QuotasPaneView,
		}),
	]);
});

/** The pane: every provider's card at the session's place, the one the conversation's model uses first and marked. */
function QuotasPaneView({ conversation, session }: SidePartProps<undefined>) {
	const t = useSay();
	const agent = useSessionAgent(session, MODELS);
	const listed = useProviderRows(session);
	const inUse = agent.kind === "ready" ? providerOf(agent.held.data, conversation) : undefined;
	return (
		<div className={styles.pane} data-quotas-pane="">
			<div className={styles.paneHead}>
				<h2 className={styles.paneTitle}>{t("paneTitle")}</h2>
				{inUse === undefined ? null : <span className={styles.note}>{t("inUse", nameOf(listed, inUse))}</span>}
			</div>
			<QuotaList first={inUse} workspace={session} />
		</div>
	);
}

/** The provider's name as the list has it, else its id: the line "In use: Anthropic". */
function nameOf(listed: ReturnType<typeof useProviderRows>, provider: ProviderId): string {
	return listed.kind === "ready" ? (listed.rows.find((row) => row.thing === provider)?.name ?? provider) : provider;
}

/** The provider of the conversation's model (`conversation`), else of the session's; `undefined` while neither is chosen. */
function providerOf(
	data: {
		readonly model: ModelChoiceLike | null;
		readonly conversations: {
			readonly rows: readonly { readonly conversation: ConversationKey; readonly model: ModelChoiceLike | null }[];
		};
	},
	conversation: ConversationKey | undefined,
): ProviderId | undefined {
	const own =
		conversation === undefined
			? undefined
			: data.conversations.rows.find((entry) => entry.conversation === conversation)?.model;
	return (own ?? data.model)?.provider;
}

/** The part of a model choice the pane reads. */
type ModelChoiceLike = { readonly provider: ProviderId };
