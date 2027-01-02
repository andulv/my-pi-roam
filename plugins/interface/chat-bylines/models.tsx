import type { SessionId } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { AgentConversation } from "@earendil-works/pi-roam/v1/sessions";
import {
	type ConversationView,
	type EntryRecord,
	type LiveState,
	useAction,
	useHeld,
} from "@earendil-works/pi-roam/v1/web";
import { type RefObject, useEffect, useEffectEvent, useLayoutEffect, useState } from "react";
import { modelLabel } from "./labels.ts";

type Source = { root: HTMLElement; session: SessionId; conversation: ConversationKey };
// One view subscription per conversation. With read-only access there is no
// composer; the first mounted answer footer owns the reader instead.
const owners = new WeakMap<HTMLElement, Map<string, Set<(source: Source) => void>>>();
export function ModelReader({
	anchor,
	conversation,
}: {
	anchor: RefObject<HTMLElement | null>;
	conversation?: ConversationKey;
}) {
	const [source, set] = useState<Source>();
	useEffect(() => {
		const root = anchor.current?.closest<HTMLElement>("[data-coding-session],[data-transcript-session]");
		const key =
			conversation ??
			(anchor.current?.closest<HTMLElement>("[data-transcript]")?.dataset.transcript as ConversationKey | undefined);
		const session = (root?.dataset.codingSession ?? root?.dataset.transcriptSession) as SessionId | undefined;
		if (!root || !key || !session) return;
		const groups = owners.get(root) ?? new Map<string, Set<(source: Source) => void>>();
		owners.set(root, groups);
		const group = groups.get(key) ?? new Set<(source: Source) => void>();
		groups.set(key, group);
		const value = { root, session, conversation: key };
		group.add(set);
		if (group.size === 1) set(value);
		return () => {
			const leader = group.values().next().value === set;
			group.delete(set);
			if (!group.size) groups.delete(key);
			else if (leader) group.values().next().value?.(value);
		};
	}, [anchor, conversation]);
	return source ? <Details {...source} /> : null;
}
function Details({ root, session, conversation }: Source) {
	const hold = useHeld(AgentConversation, { session, conversation }, ["view"]);
	const reader = hold.kind === "ready" ? hold.held.can.read : undefined;
	const view = hold.kind === "ready" ? (hold.held.data.view as ConversationView | null) : undefined;
	const { overlap } = useAction(reader);
	const earlier = useEffectEvent(async (entry: EntryRecord["id"]) => {
		if (!reader) return;
		const result = await overlap((ctx) => reader.entries({ minEntry: entry, maxEntry: entry, limit: 1 }, ctx));
		if (result.kind === "done") return result.value.items[0] as EntryRecord | undefined;
	});
	const live = (view?.docs["pi.live"] as LiveState | undefined)?.generation?.message;
	const liveLabel = modelLabel(live);
	const liveKey = live ? `a:${live.timestamp}` : "";
	const entries = view?.entries;
	useLayoutEffect(() => {
		if (!entries || !reader) return;
		const known = new Map(entries.map((e) => [e.id, e]));
		let stopped = false;
		const selector = `section[data-transcript="${CSS.escape(conversation)}"] article[data-transcript-answer]`;
		function show(el: Element, label: string) {
			if (label) el.setAttribute("data-chat-model", label);
			else el.removeAttribute("data-chat-model");
		}
		function paint(el: Element) {
			const row = el.closest("[data-scroll-anchor]");
			const key = row?.getAttribute("data-scroll-anchor");
			if (!row || !key) return;
			if (key === liveKey) {
				show(el, liveLabel);
				return;
			}
			if (!/^entry:\d+$/.test(key)) return;
			const id = Number(key.slice(6)) as EntryRecord["id"];
			function apply(entry?: EntryRecord) {
				const message = entry?.model?.[0];
				if (message?.role === "assistant") show(el, modelLabel(message));
			}
			const entry = known.get(id);
			if (entry) apply(entry);
			else if (!el.hasAttribute("data-chat-model"))
				void earlier(id).then((old) => {
					if (!stopped && old && row.getAttribute("data-scroll-anchor") === key) apply(old);
				});
		}
		for (const el of root.querySelectorAll(selector)) paint(el);
		const watcher = new MutationObserver((changes) => {
			for (const change of changes) {
				if (change.type === "attributes" && change.target instanceof Element) {
					const el = change.target.querySelector(selector);
					if (el) paint(el);
				}
				for (const node of change.addedNodes)
					if (node instanceof Element) {
						if (node.matches(selector)) paint(node);
						for (const el of node.querySelectorAll(selector)) paint(el);
					}
			}
		});
		watcher.observe(root, {
			subtree: true,
			childList: true,
			attributes: true,
			attributeFilter: ["data-scroll-anchor"],
		});
		return () => {
			stopped = true;
			watcher.disconnect();
		};
	}, [root, conversation, entries, reader, liveKey, liveLabel]);
	return null;
}
