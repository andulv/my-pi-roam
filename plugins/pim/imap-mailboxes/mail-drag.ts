import { type DragEvent, useLayoutEffect, useRef, useState } from "react";
import type { Row } from "./contract.ts";

// A drop is local to one mounted mailbox and list. Keep even Message-IDs out
// of DataTransfer: a drag onto another app has nothing useful to export.
export type MailDrag = ReturnType<typeof useMailDrag>;
export function useTransfer<T>(type: string, scope: unknown) {
	const transferType = `application/x-pi-${type}-move`;
	const [transfer, setTransfer] = useState<{ token: string; payload: T; scope: unknown }>();
	const [over, hover] = useState<string>();
	const badge = useRef<HTMLDivElement>(null);
	const active = transfer && transfer.scope === scope ? transfer : undefined;
	function end() {
		setTransfer(undefined);
		hover(undefined);
	}
	// The source node might disappear before the browser sends dragend.
	useLayoutEffect(() => {
		if (transfer && !active) {
			setTransfer(undefined);
			hover(undefined);
		}
	}, [transfer, active]);
	function start(e: DragEvent, payload: T, label: string) {
		if (!scope) {
			e.preventDefault();
			return;
		}
		const token = crypto.randomUUID();
		e.dataTransfer.effectAllowed = "move";
		e.dataTransfer.setData(transferType, token);
		if (badge.current) {
			badge.current.textContent = label;
			e.dataTransfer.setDragImage(badge.current, -12, 12);
		}
		setTransfer({ token, payload, scope });
	}
	function target(name: string, valid: boolean, drop: (payload: T) => void) {
		if (!active) return {};

		return {
			"data-drop": valid && over === name,
			onDragOver(e: DragEvent) {
				if (!e.dataTransfer.types.includes(transferType)) return;
				e.preventDefault();
				e.stopPropagation();
				e.dataTransfer.dropEffect = valid ? "move" : "none";
				hover(name);
			},
			onDragLeave(e: DragEvent) {
				if (e.relatedTarget instanceof Node && e.currentTarget.contains(e.relatedTarget)) return;
				hover((old) => (old === name ? undefined : old));
			},
			onDrop(e: DragEvent) {
				e.preventDefault();
				e.stopPropagation();
				if (e.dataTransfer.getData(transferType) !== active.token) return;
				end();
				if (valid) drop(active.payload);
			},
		};
	}
	return { enabled: !!scope, value: active?.payload, start, end, badge, target, over };
}
export function useMailDrag(from: string, rows: Row[] | undefined, move: (to: string, ids: string[]) => void) {
	const drag = useTransfer<string[]>("mail", from && rows);
	const { over, value: ids } = drag;
	const hint = !ids
		? ""
		: over === undefined
			? "Drop on a folder to move"
			: !over || over === from
				? "Choose a different folder"
				: `Move ${ids.length} to ${over}`;
	return {
		...drag,
		ids,
		hint,
		start: (e: DragEvent, ids: string[]) =>
			drag.start(e, ids, `Move ${ids.length} ${ids.length === 1 ? "message" : "messages"}`),
		target: (name: string) => drag.target(name, !!name && name !== from, (items) => move(name, items)),
	};
}
