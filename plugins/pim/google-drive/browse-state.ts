import { int, type ThingId } from "@earendil-works/pi-roam/v1";
import { plugin, slotOf, useHost, usePageSlot } from "@earendil-works/pi-roam/v1/web";
import { useCallback } from "react";

const drive = plugin("catherder.google-drive");
const position = drive.pageSlot<number>("scroll", { initial: 0 });
const width = drive.pageSlot("tree-width", {
	initial: 250,
	stored: { version: 1, schema: int({ min: 140, max: 4096 }) },
});

// Keep offsets in the page, without re-rendering on scroll. The list or tree fills asynchronously.
export function useScroll(part: string) {
	const saved = slotOf(useHost(), position, part);
	return useCallback(
		(node: HTMLElement | null) => {
			if (!node) return;
			const top = saved.read();
			const watch = new ResizeObserver(() => {
				if (node.scrollHeight - node.clientHeight < top) return;
				node.scrollTop = top;
				watch.disconnect();
			});
			if (top) for (const child of node.children) watch.observe(child);
			const remember = () => {
				watch.disconnect();
				saved.set(node.scrollTop);
			};
			node.addEventListener("scroll", remember);
			return () => {
				watch.disconnect();
				node.removeEventListener("scroll", remember);
			};
		},
		[saved],
	);
}

export function useTreePanel(scope: string, thing: ThingId) {
	const scroll = useScroll(scope);
	const [size, save] = usePageSlot(width, thing);
	const ref = useCallback(
		(node: HTMLElement | null) => {
			if (!node) return;
			const stop = scroll(node);
			// CSS resize changes the inline width, unlike temporary narrow-pane constraints.
			const watch = new MutationObserver(() => {
				const next = Math.round(Number.parseFloat(node.style.width));
				if (next >= 140 && next <= 4096) save(next);
			});
			watch.observe(node, { attributeFilter: ["style"] });
			return () => {
				watch.disconnect();
				stop?.();
			};
		},
		[scroll, save],
	);
	return { ref, style: { width: size } };
}
