// A message field, a terminal and others take the keyboard's focus by themselves once they have loaded. In a pinned
// pane that would take it from the page the person just opened, so there a field gets the focus only once the person was
// in that pane: by a press, by Tab, or by a click in the sidebar that goes to it.
import type { PaneId } from "@earendil-works/pi-roam/v1/web/layout";
import { type FocusEvent, useEffect, useMemo, useRef } from "react";

const FIELD = "textarea, input, [contenteditable=true], [role=textbox]";

function paneAt(target: EventTarget): PaneId | undefined {
	const body = target instanceof Element ? target.closest<HTMLElement>("[data-pane-body]") : null;
	return body?.dataset.pane as PaneId | undefined;
}

export function useFocusOfThePerson() {
	const been = useRef(new Set<PaneId>());
	/** Tab was the last key: the focus it moves is the person's. */
	const tabbed = useRef(false);
	useEffect(() => {
		const key = (event: KeyboardEvent) => {
			tabbed.current = event.key === "Tab";
		};
		const press = () => {
			tabbed.current = false;
		};
		document.addEventListener("keydown", key, { capture: true });
		document.addEventListener("pointerdown", press, { capture: true });
		return () => {
			document.removeEventListener("keydown", key, { capture: true });
			document.removeEventListener("pointerdown", press, { capture: true });
		};
	}, []);
	return useMemo(() => {
		const allow = (pane: PaneId | undefined) => {
			if (pane !== undefined) been.current.add(pane);
		};
		return {
			allow,
			/** The pane's content was drawn anew: it may take the focus by itself again. */
			arrived: (pane: PaneId) => void been.current.delete(pane),
			events: {
				onPointerDownCapture: (event: { readonly target: EventTarget }) => allow(paneAt(event.target)),
				onFocusCapture: (event: FocusEvent<HTMLElement>) => {
					const { target } = event;
					const pane = paneAt(target);
					if (pane === undefined || been.current.has(pane)) return;
					if (tabbed.current || !target.matches(FIELD)) return allow(pane);
					target.blur();
				},
			},
		};
	}, []);
}
