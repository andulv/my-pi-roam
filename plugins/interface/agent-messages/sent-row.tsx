import { imageLinks, Markdown } from "@earendil-works/elanor-markdown/react";
import { Message } from "@earendil-works/elanor-react";
import { checkValue, type FacetSelf, SessionId } from "@earendil-works/pi-roam/v1";
import {
	SmartToyIcon,
	useAction,
	useHeld,
	useLinks,
	useLocate,
	useMessages,
	useNames,
} from "@earendil-works/pi-roam/v1/web";
import { type ItemCall, toolCard } from "@earendil-works/pi-roam/v1/web/transcript";
import { useEffect, useEffectEvent, useMemo, useState } from "react";
import { SEND, type SentMessage, SentMessages } from "./contract.ts";
import { agentMessages } from "./plugin.ts";
import styles from "./sent.module.css";
import { previewOf } from "./sent.ts";

export const messages = agentMessages.messages({
	en: {
		sent: "Messaged another session",
		sending: "Messaging another session",
		to: (name: string) => `To ${name}`,
		another: "another session",
		role: "message to another session",
		more: "Show more",
		less: "Show less",
	},
});

// Replaces the built-in card of this one tool. Pi Roam keeps the first by plugin folder name and reports the second, so
// this plugin's folder must sort before `agent-to-agent`: don't rename it. A send that is running or failed keeps the
// built-in's words, never the look of a sent message.
export function sentCard(self: FacetSelf) {
	toolCard(self, SEND, {
		standalone: true,
		describe: () => ({ kind: "agent", verb: messages.message("sent") }),
		running: () => ({ kind: "agent", verb: messages.message("sending") }),
		description: (call) => previewOf(call.args).message.split("\n", 1)[0]?.trim() || undefined,
		item: SentRow,
	});
}

// As Chat Bylines writes the other messages' times.
const TIME = {
	weekday: "short",
	day: "numeric",
	month: "short",
	year: "numeric",
	hour: "2-digit",
	minute: "2-digit",
	second: "2-digit",
	hourCycle: "h23",
} as const;

// Rows unmount as they scroll away. A sent message never changes, so each is read once per page;
// `null`: no saved call, as in history copied from another session.
const read = new Map<string, SentMessage | null>();

function SentRow({ call }: { call: ItemCall }) {
	// The transcript passes its nested call whole; `ItemCall` leaves the ID out of its type.
	const id = (call as ItemCall & { readonly toolCall?: string }).toolCall;
	const key = `${call.session}:${id}`;
	const [, redraw] = useState(0);
	const saved = read.get(key);
	const hold = useHeld(SentMessages, { session: call.session }, []);
	const reader = hold.kind === "ready" ? hold.held.can.read : undefined;
	const { overlap } = useAction(reader);
	const load = useEffectEvent(async () => {
		if (!reader || id === undefined) return;
		const result = await overlap((ctx) => reader.find({ call: id }, ctx));
		if (result.kind !== "done") return;
		read.set(key, result.value);
		redraw((n) => n + 1);
	});
	const wanted = reader !== undefined && saved === undefined;
	// biome-ignore lint/correctness/useExhaustiveDependencies: another call is another message.
	useEffect(() => {
		if (wanted) void load();
	}, [wanted, key]);
	const preview = useMemo(() => previewOf(call.args), [call.args]);
	return <Sent to={saved?.to ?? preview.to} message={saved?.message ?? preview.message} at={saved?.at} />;
}

function Sent({ to, message, at }: { to: string | undefined; message: string; at: number | undefined }) {
	const { t, locale } = useMessages(messages);
	const time = at ? new Date(at) : undefined;
	return (
		<Message.Root aria-roledescription={t("role")} className={styles.sent} data-chat-sent="">
			<Message.Bubble>
				<Message.Sender>
					<SmartToyIcon aria-hidden />
					<Recipient to={to} />
				</Message.Sender>
				<Message.Text showMoreLabel={t("more")} showLessLabel={t("less")}>
					{/* Another agent's words may come back in these: pictures stay links, never loaded. */}
					<Markdown breaks components={imageLinks} text={message} />
				</Message.Text>
				{time ? (
					<time className={styles.time} dateTime={time.toISOString()}>
						{time.toLocaleString(locale, TIME)}
					</time>
				) : null}
			</Message.Bubble>
		</Message.Root>
	);
}

// Named as the reader sees it now; a link only where they may open it.
function Recipient({ to }: { to: string | undefined }) {
	const { t } = useMessages(messages);
	const names = useNames();
	const links = useLinks();
	const target =
		to === undefined || checkValue(SessionId, to) !== undefined
			? undefined
			: ({ kind: "workspace", workspace: to as SessionId } as const);
	const found = useLocate(target);
	const row = found.kind === "ready" && found.placement === "workspace" ? found.row : undefined;
	if (!target || !row) return t("to", t("another"));
	const name = t("to", names.place(row.kind, row.name));
	return row.present ? <a href={links.href(target)}>{name}</a> : name;
}
