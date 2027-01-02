// Web facet for `catherder.subscriptions`: the session's side pane (**+ → Subscriptions**), the composer's gauge for
// the conversation's provider, the same panel as a modal route over any page, and the one command that opens whichever
// is at hand (the pane inside a session's area, the panel anywhere else).

import { Drawer, Heading, IconButton, Modal } from "@earendil-works/elanor-react";
import { defineFacet, type SessionId, Translations } from "@earendil-works/pi-roam/v1";
import type { ProviderId } from "@earendil-works/pi-roam/v1/providers";
import {
	CloseIcon,
	type Command,
	command,
	ErrorLine,
	pageHold,
	useCommand,
	useEvents,
	useHeld,
	useMe,
	useMessages,
	useNarrowViewport,
} from "@earendil-works/pi-roam/v1/web";
import { useSessionTabs } from "@earendil-works/pi-roam/v1/web/coding";
import {
	CommandScopeProvider,
	type ModalRouteProps,
	modalRouteView,
	openModalRoute,
	useOverlayCommandScope,
} from "@earendil-works/pi-roam/v1/web/kit";
import { useSessionModels } from "@earendil-works/pi-roam/v1/web/providers";
import {
	composerPart,
	SessionParts,
	type SideCommandsProps,
	type SidePartProps,
	type SideTabNameProps,
	sidePart,
} from "@earendil-works/pi-roam/v1/web/transcript";
import { useMemo, useState } from "react";
import { SubscriptionsPaneClose } from "./contract.ts";
import { SubscriptionsModalRoute, SubscriptionsPane } from "./contract.web.ts";
import { formatPercent, windowLength } from "./figure.ts";
import { ComposerQuotaGauge, useConversationProvider } from "./gauge.tsx";
import { SubscriptionsIcon } from "./icon.tsx";
import { messages } from "./messages.ts";
import { closableSidePaneIds } from "./pane-close.ts";
import { SubscriptionsPanel } from "./panel.tsx";
import { subscriptionsPlugin } from "./plugin.ts";
import { type SendTarget, SendToAgent } from "./send-to-agent.tsx";
import { type SubscriptionState, useSubscriptionsData } from "./store.ts";
import styles from "./subscriptions.module.css";

/** Opens the panel: beside the conversation inside a session's area, over the page anywhere else. */
export const SubscriptionsCommand: Command = {
	id: subscriptionsPlugin.id("open-pane"),
	title: messages.message("commandOpen"),
	icon: SubscriptionsIcon,
};

export default defineFacet((_host, self) => {
	self.contribute(Translations, messages.translations);
	command(self, SubscriptionsCommand);
	pageHold(self, SubscriptionsPageHold);
	modalRouteView(self, { id: SubscriptionsModalRoute, component: SubscriptionsModalRoutePart });
	self.contribute(SessionParts, [
		sidePart({
			token: SubscriptionsPane,
			title: messages.message("title"),
			icon: SubscriptionsIcon,
			component: SubscriptionsSidePane,
			tabName: PaneCloseWatcher,
			route: {
				parse: () => ({ value: undefined, inner: [] }),
				format: () => [],
			},
			keepMounted: true,
			commands: SubscriptionsSessionCommands,
		}),
	]);
	composerPart(self, { slot: "footer", part: subscriptionsPlugin.id("gauge"), component: ComposerQuotaGauge });
});

/** The command where no session area is at hand: the panel over the page. */
function SubscriptionsPageHold() {
	const me = useMe();
	const owner = me?.kind === "person" && me.owner;
	useCommand(SubscriptionsCommand, owner ? () => openModalRoute(SubscriptionsModalRoute) : undefined);
	return null;
}

/** The command inside a session's area: the pane beside the conversation. */
function SubscriptionsSessionCommands({ open }: SideCommandsProps<undefined>) {
	const me = useMe();
	const owner = me?.kind === "person" && me.owner;
	useCommand(SubscriptionsCommand, owner ? () => open() : undefined);
	return null;
}

const CLOSE_READ = [] as const;

// The tab-name reporter is mounted for background tabs too; the pane content need not stay mounted.
function PaneCloseWatcher({ session }: SideTabNameProps<undefined>) {
	const tabs = useSessionTabs();
	const hold = useHeld(SubscriptionsPaneClose, tabs ? { session } : undefined, CLOSE_READ);
	const read = hold.kind === "ready" ? hold.held.can.read : undefined;
	useEvents(read?.requested, () => {
		if (!tabs) return;
		const ids = closableSidePaneIds(tabs.views, SubscriptionsPane.part);
		if (ids.length > 0) tabs.close(ids);
	});
	return null;
}

/** A card folds and unfolds; the panel keeps which are folded while it shows. */
function useFolds(): {
	readonly folded: readonly ProviderId[];
	readonly onFold: (providerId: ProviderId) => void;
} {
	const [folded, setFolded] = useState<readonly ProviderId[]>([]);
	return useMemo(
		() => ({
			folded,
			onFold: (providerId: ProviderId) =>
				setFolded((now) =>
					now.includes(providerId) ? now.filter((id) => id !== providerId) : [...now, providerId],
				),
		}),
		[folded],
	);
}

/** The pane beside a conversation: every provider, the conversation's own marked and never folded. */
export function SubscriptionsSidePane({ session, conversation }: SidePartProps<undefined>) {
	const { t } = useMessages(messages);
	const me = useMe();
	const owner = me?.kind === "person" && me.owner;
	const activeProviderId = useConversationProvider({ session, conversation });
	const state = useSubscriptionsData(owner);
	const models = useSessionModels(owner ? session : undefined, "own");
	const counts = useMemo(
		() =>
			new Map<ProviderId, number>(
				models.kind === "ready" ? models.rows.map(({ provider, models: rows }) => [provider, rows.length]) : [],
			),
		[models],
	);
	const folds = useFolds();
	if (!owner) {
		return (
			<div className={styles.panel} data-subscriptions-pane="">
				<div className={styles.body}>
					<ErrorLine text={t("ownerOnly")} />
				</div>
			</div>
		);
	}
	return (
		<div className={styles.pane} data-subscriptions-pane="">
			<SubscriptionsPanel
				actions={
					<PaneSend
						activeProviderId={activeProviderId}
						conversation={conversation}
						session={session}
						state={state}
					/>
				}
				activeProviderId={activeProviderId}
				folded={folds.folded}
				models={counts}
				onFold={folds.onFold}
				state={state}
			/>
		</div>
	);
}

/** Sends the active provider's percentages to the agent: never account names, balances or billing details. */
function PaneSend({
	session,
	conversation,
	state,
	activeProviderId,
}: {
	readonly session: SessionId;
	readonly conversation: SendTarget["conversation"];
	readonly state: SubscriptionState;
	readonly activeProviderId: ProviderId | undefined;
}) {
	const { t } = useMessages(messages);
	const context = () => {
		const account = state.accounts.find((entry) => entry.providerId === activeProviderId);
		if (!account?.usage || account.stale || account.error || state.loading || state.error) return null;
		const windows = account.usage.windows.filter((w) => w.usedPercent > 0 || !w.meteredFeature || w.limitReached);
		if (windows.length === 0) return null;
		return [
			t("sendProvider", account.provider),
			...windows
				.slice(0, 3)
				.map((window, index) =>
					t(
						"sendQuotaUsed",
						index + 1,
						window.durationSeconds === null ? "" : windowLength(window.durationSeconds),
						formatPercent(window.usedPercent),
					),
				),
		].join("\n");
	};
	return (
		<SendToAgent
			compact
			context={context}
			disabled={!context()}
			source={t("title")}
			t={t}
			target={{ session, conversation }}
		/>
	);
}

/** The panel over whatever page shows: a modal on a desktop, a sheet on a phone; its toolbar holds the title and close. */
function SubscriptionsModalRoutePart({ close }: ModalRouteProps) {
	const { t } = useMessages(messages);
	const narrow = useNarrowViewport();
	const me = useMe();
	const owner = me?.kind === "person" && me.owner;
	const state = useSubscriptionsData(owner);
	const scope = useOverlayCommandScope();
	const folds = useFolds();
	const closed = (open: boolean) => {
		if (!open) close();
	};
	const trailing = (
		<IconButton
			aria-label={t("close")}
			data-subscriptions-close=""
			density="compact"
			hierarchy="tertiary"
			onClick={close}
			title={t("close")}
		>
			<CloseIcon />
		</IconButton>
	);
	const panel = owner ? (
		<SubscriptionsPanel
			folded={folds.folded}
			heading={
				narrow ? (
					<Heading className={styles.modalTitle} level={2} size={6}>
						{t("title")}
					</Heading>
				) : (
					<Modal.Title className={styles.modalTitle}>{t("title")}</Modal.Title>
				)
			}
			onFold={folds.onFold}
			state={state}
			trailing={trailing}
		/>
	) : (
		<div className={styles.panel}>
			<div className={styles.body}>
				<ErrorLine text={t("ownerOnly")} />
			</div>
		</div>
	);
	if (narrow) {
		return (
			<Drawer.Root onOpenChange={closed} open>
				<Drawer.Portal>
					<Drawer.Backdrop />
					<Drawer.Viewport>
						<Drawer.Popup className={styles.sheet} data-subscriptions-sheet="" ref={scope.ref}>
							<CommandScopeProvider scope={scope}>{panel}</CommandScopeProvider>
						</Drawer.Popup>
					</Drawer.Viewport>
				</Drawer.Portal>
			</Drawer.Root>
		);
	}
	return (
		<Modal.Root onOpenChange={closed} open>
			<Modal.Portal>
				<Modal.Backdrop variant="blur" />
				<Modal.Viewport>
					<Modal.Popup className={styles.modal} data-subscriptions-modal="" ref={scope.ref}>
						<CommandScopeProvider scope={scope}>{panel}</CommandScopeProvider>
					</Modal.Popup>
				</Modal.Viewport>
			</Modal.Portal>
		</Modal.Root>
	);
}
