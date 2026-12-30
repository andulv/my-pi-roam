// The plugin on the page, in the three places a quota belongs: a group in the coding rail (a provider per row, its
// binding window as a line; a press opens every provider's card), the command "Provider Quotas" (⌘K) opening the same cards in a
// sheet from anywhere, and the composer's footer line for the provider of the session's model, opening that one's card.
// Each holds what it shows: the rail's rows hold while the rail shows, a sheet's cards while it is open, so a provider's
// service is asked only for what's on screen, and at most every few minutes each.

import { defineFacet, PI_WORKSPACE, type SessionId, Translations, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import type { ProviderId } from "@earendil-works/pi-roam/v1/providers";
import {
	type Command,
	command,
	MonitoringIcon,
	pageHold,
	SheetFrame,
	useCommand,
	useSheet,
} from "@earendil-works/pi-roam/v1/web";
import { CodingRailSections } from "@earendil-works/pi-roam/v1/web/coding";
import { ProviderMark } from "@earendil-works/pi-roam/v1/web/providers";
import { useSessionAgent } from "@earendil-works/pi-roam/v1/web/sessions";
import { type ComposerButtonProps, composerPart } from "@earendil-works/pi-roam/v1/web/transcript";
import { useMinuteClock } from "./clock.ts";
import { isReading } from "./contract.ts";
import { quotaOf, useProviderQuota } from "./contract.web.ts";
import { messages } from "./messages.ts";
import { quotasPlugin } from "./plugin.ts";
import { type ProviderRow, QuotaCard } from "./quota-card.tsx";
import { QuotaLine } from "./quota-line.tsx";
import { QuotaList, useProviderRows } from "./quota-list.tsx";
import styles from "./quotas.module.css";
import { useSay } from "./say.ts";

/** The command: opens every provider's quotas in a sheet. */
export const OpenQuotas: Command = {
	id: quotasPlugin.id("open"),
	title: messages.message("command"),
	icon: MonitoringIcon,
};

/** Every sheet of this plugin's id (each component's sheets are its own, so one id serves all). */
const SHEET = "quotas";

/** What the footer reads of the session's agent thing: its conversations' models and the session's own. */
const MODELS = ["model", "conversations"] as const;

export default defineFacet((_host, self) => {
	self.contribute(Translations, messages.translations);
	command(self, OpenQuotas);
	pageHold(self, QuotasSheet);
	self.contribute(CodingRailSections, [
		{
			slot: "body",
			part: quotasPlugin.id("section"),
			order: 80,
			title: messages.message("sectionTitle"),
			component: QuotasSection,
		},
	]);
	composerPart(self, { slot: "footer", part: quotasPlugin.id("footer"), component: QuotaFooter });
});

/** The command's sheet: every provider's card, opened from anywhere by ⌘K. */
function QuotasSheet() {
	const t = useSay();
	const sheet = useSheet();
	const open = sheet.open;
	useCommand(OpenQuotas, () => open(SHEET));
	if (!sheet.isOpen(SHEET)) return null;
	return (
		<SheetFrame onClose={sheet.close} title={t("sheetTitle")}>
			<QuotaList workspace={PI_WORKSPACE} />
		</SheetFrame>
	);
}

/** The rail's group: a provider per row (its mark, its name, its line), a press opening every provider's card here. */
function QuotasSection({ root }: { readonly root: WorkspaceId }) {
	const t = useSay();
	const now = useMinuteClock();
	const sheet = useSheet();
	const listed = useProviderRows(root);
	if (listed.kind !== "ready") return null;
	return (
		<div className={styles.section} data-quotas-section="">
			{listed.rows.map((row) => (
				<button className={styles.row} key={row.thing} onClick={() => sheet.open(SHEET)} type="button">
					<span className={styles.rowHead}>
						<ProviderMark kind={row.kind} name={row.name} />
						<span className={styles.rowName}>{row.name}</span>
					</span>
					<QuotaLine className={styles.rowLine} now={now} provider={row.thing} />
				</button>
			))}
			{sheet.isOpen(SHEET) ? (
				<SheetFrame onClose={sheet.close} title={t("sheetTitle")}>
					<QuotaList workspace={root} />
				</SheetFrame>
			) : null}
		</div>
	);
}

/** The composer's footer line, in a session: nothing on a start screen, which has no model of its own yet. */
function QuotaFooter({ where }: ComposerButtonProps) {
	return where.session === undefined ? null : (
		<SessionQuotaFooter conversation={where.conversation} session={where.session} workspace={where.workspace} />
	);
}

/** The composer's footer line: the quota of the provider of the session's model, opening that provider's card. */
function SessionQuotaFooter({
	conversation,
	session,
	workspace,
}: {
	readonly conversation: ConversationKey | undefined;
	readonly session: SessionId;
	readonly workspace: WorkspaceId;
}) {
	const t = useSay();
	const sheet = useSheet();
	const now = useMinuteClock();
	const agent = useSessionAgent(session, MODELS);
	const listed = useProviderRows(workspace);
	const provider = agent.kind === "ready" ? providerOf(agent.held.data, conversation) : undefined;
	const row =
		listed.kind === "ready" && provider !== undefined
			? listed.rows.find((candidate) => candidate.thing === provider)
			: undefined;
	const hold = useProviderQuota(provider);
	const quota = quotaOf(hold);
	const shown =
		row !== undefined && hold.kind === "ready" && quota !== undefined && quota !== null && isReading(quota);
	if (!shown || row === undefined) return null;
	return (
		<>
			<button
				className={styles.footer}
				onClick={() => sheet.open(SHEET)}
				title={t("quotaOf", row.name)}
				type="button"
				data-quotas-footer=""
			>
				<QuotaLine now={now} provider={row.thing} />
			</button>
			{sheet.isOpen(SHEET) ? <ProviderSheet onClose={sheet.close} row={row} now={now} /> : null}
		</>
	);
}

/** One provider's card in a sheet. */
function ProviderSheet({
	onClose,
	now,
	row,
}: {
	readonly onClose: () => void;
	readonly now: number;
	readonly row: ProviderRow;
}) {
	const t = useSay();
	return (
		<SheetFrame onClose={onClose} title={t("sheetTitle")}>
			<div className={styles.sheet} data-quotas-list="">
				<QuotaCard now={now} provider={row} />
			</div>
		</SheetFrame>
	);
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

/** The part of a model choice the footer reads. */
type ModelChoiceLike = { readonly provider: ProviderId };
