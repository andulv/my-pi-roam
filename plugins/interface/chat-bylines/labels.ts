export function formatter(locale?: string) {
	const format = new Intl.DateTimeFormat(locale, {
		weekday: "short",
		day: "numeric",
		month: "short",
		year: "numeric",
		hour: "2-digit",
		minute: "2-digit",
		second: "2-digit",
		hourCycle: "h23",
	});
	return (iso: string) => {
		const date = new Date(iso);
		return Number.isFinite(date.getTime()) ? format.format(date) : undefined;
	};
}

const bubble = 'article[data-transcript-user="own"] > div:first-child';
const answer = "article[data-transcript-answer]";
const time = "article[data-transcript-user] > div:first-child > div > time[datetime]";
const targets = [bubble, answer, time].join(",");
// Only add attributes. React owns the nodes, including the original time text.
export function observe(
	root: HTMLElement,
	reader: string,
	stamp: ReturnType<typeof formatter>,
	names: ReadonlyMap<string, string>,
) {
	function decorate(el: Element) {
		if (el.matches(time)) {
			const label = stamp(el.getAttribute("datetime") ?? "");
			if (label) {
				el.setAttribute("data-chat-date", label);
				el.setAttribute("aria-label", label);
			} else clear(el);
		} else if (el.matches(bubble)) {
			el.setAttribute("data-chat-by", reader);
		} else if (el.matches(answer)) {
			const pane = el.closest("[data-subagents-pane]");
			el.setAttribute(
				"data-chat-by",
				pane ? names.get(pane.getAttribute("data-subagents-pane") ?? "") || "Assistant" : "Pi",
			);
		}
	}
	function clear(el: Element) {
		if (el.hasAttribute("data-chat-date")) {
			el.removeAttribute("aria-label");
			el.removeAttribute("data-chat-date");
		}
		el.removeAttribute("data-chat-by");
	}
	function scan(el: Element) {
		if (el.matches(targets)) decorate(el);
		for (const item of el.querySelectorAll(targets)) decorate(item);
	}
	scan(root);
	const watcher = new MutationObserver((changes) => {
		for (const change of changes) {
			if (change.type === "attributes" && change.target instanceof Element) {
				if (change.attributeName === "datetime") decorate(change.target);
				else {
					const first = change.target.firstElementChild;
					if (first) clear(first);
					scan(change.target);
				}
			}
			for (const node of change.addedNodes) if (node instanceof Element) scan(node);
		}
	});
	watcher.observe(root, {
		childList: true,
		subtree: true,
		attributes: true,
		attributeFilter: ["datetime", "data-transcript-user", "data-subagents-pane"],
	});
	return () => {
		watcher.disconnect();
		for (const el of root.querySelectorAll("[data-chat-by],[data-chat-date]")) clear(el);
	};
}

// The response is authoritative, not the composer's current choice.
export function modelLabel(message?: { model?: string; thinkingLevel?: string; providerThinkingLevel?: string }) {
	if (!message?.model) return "";
	const level = message.thinkingLevel ?? message.providerThinkingLevel;
	return ` · ${message.model}${level ? ` (${level})` : ""}`;
}
