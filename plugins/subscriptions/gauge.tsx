// The composer's gauge (`ComposerParts`, the footer row of every session's composer): the limits of the conversation's
// model provider as a ring and a line ("5h 7% · 7d 21%"), coloured by the worst of their paces. Its popover shows the
// provider's card, refreshes it and opens the panel beside the conversation.

import { IconButton } from "@earendil-works/elanor-react";
import type { SessionId } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import type { ProviderId } from "@earendil-works/pi-roam/v1/providers";
import { ConversationChoice } from "@earendil-works/pi-roam/v1/sessions";
import { Popover, RefreshIcon, useHeld, useMe, useMessages, usePopup } from "@earendil-works/pi-roam/v1/web";
import { ProviderMark } from "@earendil-works/pi-roam/v1/web/providers";
import { type ComposerButtonProps, useSessionSide } from "@earendil-works/pi-roam/v1/web/transcript";
import { type CSSProperties, useMemo } from "react";
import type { SubscriptionAccount } from "./contract.ts";
import { SubscriptionsPane } from "./contract.web.ts";
import { describeWindow, PROVIDER_META, shownWindows, summarizeAccount } from "./figure.ts";
import { messages } from "./messages.ts";
import { AccountCard, OpenInSidebarButton } from "./panel.tsx";
import { type SubscriptionState, useSubscriptionsData } from "./store.ts";
import styles from "./subscriptions.module.css";

const CHOICE_MODEL = ["model"] as const;

/** The provider of the model a conversation writes with, as its composer's picker shows it. */
export function useConversationProvider(
	target: { readonly session: SessionId; readonly conversation: ConversationKey } | undefined,
): ProviderId | undefined {
	const hold = useHeld(ConversationChoice, target, CHOICE_MODEL);
	return hold.kind === "ready" ? (hold.held.data.model?.provider ?? undefined) : undefined;
}

/** What the gauge shows: the ring's window and the line's words, or the reason there are none. */
export function gaugeFigures(
	account: SubscriptionAccount | undefined,
	now: number,
): {
	readonly ring: CSSProperties;
	readonly line: string;
	readonly pace: "on-track" | "caution" | "high" | null;
	readonly said: string;
} {
	const meta = account ? PROVIDER_META[account.provider] : undefined;
	const named = account?.accountName ?? meta?.[0] ?? "";
	if (!account) return { ring: {}, line: "", pace: null, said: "" };
	const summary = summarizeAccount(account, now);
	const primary = shownWindows(account.usage?.windows ?? [])[0];
	if (primary) {
		const view = describeWindow(primary, undefined, now);
		return { ring: view.style, line: summary.text, pace: summary.pace, said: `${named}: ${summary.text}` };
	}
	if (account.usage?.balance) {
		return {
			ring: { "--used": "0%" } as CSSProperties,
			line: summary.text,
			pace: null,
			said: `${named}: ${summary.text}`,
		};
	}
	if (account.error) {
		return {
			ring: { "--used": "100%", "--ring": "var(--semantic-color-border-negative)" } as CSSProperties,
			line: "",
			pace: "high",
			said: `${named}: ${account.error}`,
		};
	}
	return { ring: { "--used": "0%" } as CSSProperties, line: "", pace: null, said: `${named}: ${meta?.[1] ?? ""}` };
}

/** The gauge: nothing outside a session, for a reader, or for a provider no reading is for. */
export function ComposerQuotaGauge({ where }: ComposerButtonProps) {
	const me = useMe();
	const owner = me?.kind === "person" && me.owner;
	const { session, conversation } = where;
	const inSession = session !== undefined && conversation !== undefined;
	const state = useSubscriptionsData(owner && inSession);
	const providerId = useConversationProvider(inSession ? { session, conversation } : undefined);
	const side = useSessionSide();
	const account = useMemo(
		() => state.accounts.find((entry) => entry.providerId === providerId),
		[state.accounts, providerId],
	);
	if (!owner || !inSession || account === undefined) return null;
	return <Gauge account={account} state={state} openPane={side ? () => side.open(SubscriptionsPane) : undefined} />;
}

function Gauge({
	account,
	state,
	openPane,
}: {
	readonly account: SubscriptionAccount;
	readonly state: SubscriptionState;
	readonly openPane: (() => void) | undefined;
}) {
	const { t } = useMessages(messages);
	const popup = usePopup();
	const figures = gaugeFigures(account, state.now);
	const meta = PROVIDER_META[account.provider];
	return (
		<Popover.Root popup={popup}>
			<Popover.Trigger
				aria-label={figures.said}
				className={styles.gauge}
				data-pace={figures.pace ?? undefined}
				data-subscriptions-gauge={account.providerId}
				title={figures.said}
			>
				<span aria-hidden="true" className={styles.ring} style={figures.ring}>
					<ProviderMark kind={account.thingKind ?? meta[2]} name={account.accountName} size="10px" />
				</span>
				{figures.line ? <span>{figures.line}</span> : null}
			</Popover.Trigger>
			<Popover.Portal>
				<Popover.Positioner align="start" side="top" sideOffset={6}>
					<Popover.Popup className={styles.popover} data-subscriptions-popover="" initialFocus={false}>
						<AccountCard
							account={account}
							density="popover"
							footer={
								<div className={styles.popoverFoot}>
									{openPane ? <OpenInSidebarButton onClick={openPane} /> : <span />}
									<IconButton
										aria-label={t("refreshLabel")}
										data-subscriptions-refresh=""
										density="compact"
										disabled={state.loading}
										hierarchy="tertiary"
										onClick={state.refresh}
										title={t("refreshLabel")}
									>
										<RefreshIcon />
									</IconButton>
								</div>
							}
							now={state.now}
							open
						/>
					</Popover.Popup>
				</Popover.Positioner>
			</Popover.Portal>
		</Popover.Root>
	);
}
