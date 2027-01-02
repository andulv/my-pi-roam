import { defineFacet, type SessionId } from "@earendil-works/pi-roam/v1";
import { messages } from "@earendil-works/pi-roam/v1/sessions";
import { Components, componentOf, useMe, useMessages } from "@earendil-works/pi-roam/v1/web";
import { usePaneConversations } from "@earendil-works/pi-roam/v1/web/sessions";
import {
	AnswerFoot,
	type AnswerFootProps,
	type ComposerButtonProps,
	composerPart,
} from "@earendil-works/pi-roam/v1/web/transcript";
import { useLayoutEffect, useMemo, useRef } from "react";
import styles from "./labels.module.css";
import { formatter, observe } from "./labels.ts";
import { ModelReader } from "./models.tsx";
import { bylines } from "./plugin.ts";

export default defineFacet((_, self) => {
	self.contribute(Components, [componentOf(AnswerFoot, Foot, { replaces: true })]);
	composerPart(self, { slot: "footer", part: bylines.id("names"), component: Marker });
});

// A session can have several composers or none (read-only). Share one observer
// across the composers and finished answers, releasing it with the last one.
type Names = ReadonlyMap<string, string>;
const empty: Names = new Map();
const active = new WeakMap<
	HTMLElement,
	{ count: number; reader: string; locale?: string; names: Names; stop: () => void }
>();
function useLabels(names?: Names) {
	const anchor = useRef<HTMLSpanElement>(null);
	const me = useMe();
	const reader = me?.kind === "person" ? me.name : "You";
	const { locale } = useMessages(messages);
	useLayoutEffect(() => {
		const root = anchor.current?.closest<HTMLElement>("[data-coding-session],[data-transcript-session]");
		if (!root) return;
		let state = active.get(root);
		if (!state) {
			state = { count: 0, reader, locale, names: names ?? empty, stop: () => {} };
			active.set(root, state);
			root.classList.add(styles.scope);
		}
		if (!state.count || state.reader !== reader || state.locale !== locale || (names && state.names !== names)) {
			state.stop();
			state.reader = reader;
			state.locale = locale;
			state.names = names ?? state.names;
			state.stop = observe(root, reader, formatter(locale), state.names);
		}
		state.count++;
		return () => {
			if (--state.count === 0) {
				state.stop();
				active.delete(root);
				root.classList.remove(styles.scope);
			}
		};
	}, [names, reader, locale]);
	return anchor;
}
function Marker({ where }: ComposerButtonProps) {
	return where.session ? <SessionMarker session={where.session} conversation={where.conversation} /> : null;
}
function SessionMarker({
	session,
	conversation,
}: {
	session: SessionId;
	conversation: ComposerButtonProps["where"]["conversation"];
}) {
	const panes = usePaneConversations(session);
	const names = useMemo(() => {
		const map = new Map<string, string>();
		if (panes.kind === "ready")
			for (const row of panes.conversations) if (row.kind === "subagent") map.set(row.conversation, row.name);
		return map;
	}, [panes]);
	const anchor = useLabels(names);
	return (
		<>
			<span hidden ref={anchor} />
			<ModelReader anchor={anchor} conversation={conversation} />
		</>
	);
}
function Foot(props: AnswerFootProps) {
	const anchor = useLabels();
	const { locale } = useMessages(messages);
	const stamp = useMemo(() => formatter(locale), [locale]);
	const { BuiltIn, time } = props;
	return (
		<BuiltIn
			{...props}
			timeNode={
				<span ref={anchor} className={styles.stamp}>
					<ModelReader anchor={anchor} />
					{time ? <time dateTime={time.dateTime}>{stamp(time.dateTime) ?? time.label}</time> : null}
				</span>
			}
		/>
	);
}
