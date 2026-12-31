// The line between the pinned panes and the main area: dragged, or moved with the arrow keys.
import { useMessages } from "@earendil-works/pi-roam/v1/web";
import type { KeyboardEvent, PointerEvent } from "react";
import { messages } from "./messages.ts";
import styles from "./pins.module.css";
import { clampShare, type Side } from "./pins.ts";

const KEY_STEP = 0.02;

export function Edge({
	app,
	dock,
	side,
	share,
	onDrag,
	onShare,
}: {
	readonly app: HTMLElement;
	readonly dock: { readonly current: HTMLElement | null };
	readonly side: Side;
	readonly share: number;
	/** The share while it is dragged; `undefined` once it ends. */
	readonly onDrag: (share: number | undefined) => void;
	readonly onShare: (share: number) => void;
}) {
	const { t } = useMessages(messages);
	/** Which way the pointer goes to widen the pinned panes. */
	const sign = () => ((side === "start") === (getComputedStyle(app).direction !== "rtl") ? 1 : -1);
	const resize = (event: PointerEvent<HTMLElement>) => {
		const width = dock.current?.getBoundingClientRect().width;
		const beside = app.querySelector(":scope > main")?.getBoundingClientRect().width;
		if (event.button !== 0 || width === undefined || beside === undefined) return;
		event.preventDefault();
		const handle = event.currentTarget;
		const from = event.clientX;
		const shareAt = (x: number) => clampShare((width + sign() * (x - from)) / (width + beside));
		const ending = new AbortController();
		const { signal } = ending;
		handle.setPointerCapture(event.pointerId);
		handle.addEventListener("pointermove", (at: globalThis.PointerEvent) => onDrag(shareAt(at.clientX)), { signal });
		handle.addEventListener(
			"pointerup",
			(at: globalThis.PointerEvent) => {
				ending.abort();
				onShare(shareAt(at.clientX));
				onDrag(undefined);
			},
			{ signal },
		);
		handle.addEventListener(
			"pointercancel",
			() => {
				ending.abort();
				onDrag(undefined);
			},
			{ signal },
		);
	};
	const step = (event: KeyboardEvent<HTMLElement>) => {
		const way = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
		if (way === undefined) return;
		event.preventDefault();
		onShare(clampShare(share + way * sign() * KEY_STEP));
	};
	return (
		// biome-ignore lint/a11y/useSemanticElements: a focusable separator is the ARIA pattern for a splitter; <hr> takes no focus.
		<div
			aria-label={t("resize")}
			aria-orientation="vertical"
			aria-valuemax={80}
			aria-valuemin={20}
			aria-valuenow={Math.round(share * 100)}
			className={styles.edge}
			data-pinned-edge=""
			onKeyDown={step}
			onPointerDown={resize}
			role="separator"
			tabIndex={0}
		/>
	);
}
