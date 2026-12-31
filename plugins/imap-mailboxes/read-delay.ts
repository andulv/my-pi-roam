import { useAction } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useRef, useState } from "react";
import type { Letter } from "./contract.ts";
import type { Held } from "./web.tsx";

// Never infer reading from a list/highlight change or a fetch. A thread can
// have many messages below the fold. Time only the ones actually in view.
export function useReadDelay(held: Held, letters: Letter[] | undefined, enabled: boolean, poll: () => Promise<void>) {
	const { run } = useAction(held);
	const organize = held.can.organize;
	const nodes = useRef(new Map<string, HTMLElement>());
	const done = useRef(new Set<string>());
	const [failure, fail] = useState("");
	useEffect(() => {
		if (!enabled || !letters || !organize || !window.IntersectionObserver) return;
		const unread = new Map<HTMLElement, string>();
		for (const m of letters) {
			const node = nodes.current.get(m.id);
			if (node && m.unread && !done.current.has(m.id)) unread.set(node, m.id);
		}
		if (!unread.size) return;
		const visible = new Map<string, number>();
		let timer: ReturnType<typeof setTimeout> | undefined;
		let disposed = false;
		let pending = false;
		function schedule() {
			clearTimeout(timer);
			if (disposed || pending || !visible.size || document.hidden) return;
			timer = setTimeout(mark, Math.max(0, Math.min(...visible.values()) - performance.now()));
		}
		async function mark() {
			if (document.hidden || disposed) return;
			const now = performance.now();
			const messages = [...visible]
				.filter(([, at]) => at <= now)
				.slice(0, 40)
				.map(([id]) => id);
			if (messages.length) {
				pending = true;
				for (const id of messages) visible.delete(id);
				const r = await run((ctx) => organize!.mark_read({ messages }, ctx));
				pending = false;
				if (r.kind === "done" && !r.value.error) {
					for (const id of messages) done.current.add(id);
					fail("");
				} else
					fail(r.kind === "failed" ? r.error : r.kind === "done" ? r.value.error : "Cannot mark read right now.");
				await poll();
			}
			schedule();
		}
		const observer = new window.IntersectionObserver((entries) => {
			for (const entry of entries) {
				const id = unread.get(entry.target as HTMLElement);
				if (!id || done.current.has(id)) continue;
				if (entry.isIntersecting && entry.intersectionRect.height > 0 && !document.hidden) {
					if (!visible.has(id)) visible.set(id, performance.now() + 3000);
				} else visible.delete(id);
			}
			schedule();
		});
		function watch() {
			observer.disconnect();
			clearTimeout(timer);
			visible.clear();
			if (!document.hidden) for (const [node, id] of unread) if (!done.current.has(id)) observer.observe(node);
		}
		watch();
		document.addEventListener("visibilitychange", watch);
		return () => {
			disposed = true;
			observer.disconnect();
			clearTimeout(timer);
			document.removeEventListener("visibilitychange", watch);
		};
	}, [letters, enabled, organize, run, poll]);
	return { nodes, failure };
}
