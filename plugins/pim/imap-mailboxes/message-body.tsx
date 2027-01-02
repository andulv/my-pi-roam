import { useAction } from "@earendil-works/pi-roam/v1/web";
import { type ReactNode, useEffect, useMemo, useState } from "react";
import type { Letter } from "./contract.ts";
import { displayHtml } from "./display-html.ts";
import s from "./mail.module.css";
import { framePath, sandbox } from "./mail-frame.ts";
import type { Held } from "./web.tsx";

type Props = { held: Held; m: Letter };
export function MessageBody({ held, m, children }: Props & { children?: ReactNode }) {
	// External requests are opt-in for this view only, never for a sender or account.
	const [mode, show] = useState<"plain" | "formatted" | "external">(m.html ? "formatted" : "plain");
	const remote = mode === "external";
	const formatted = useMemo(
		() => (mode !== "plain" && m.html ? displayHtml(m.html, remote) : undefined),
		[m.html, mode, remote],
	);
	const canSwitch = !!(m.html && m.plain);
	return (
		<>
			{(children || canSwitch || formatted?.external) && (
				<div className={s.messageActions}>
					{children}
					{(canSwitch || formatted?.external) && (
						<div className={s.viewActions}>
							{canSwitch && (
								<button type="button" onClick={() => show(formatted ? "plain" : "formatted")}>
									{formatted ? "Plain text" : "Formatted text"}
								</button>
							)}
							{formatted?.external && (
								<button
									type="button"
									title={
										remote
											? "Hide external images and styles"
											: "Loading images and styles can tell the sender you opened this message."
									}
									onClick={() => show(remote ? "formatted" : "external")}
								>
									{remote ? "Hide external content" : "Load external content"}
								</button>
							)}
						</div>
					)}
				</div>
			)}
			{formatted ? (
				<MessageFrame key={String(remote)} held={held} m={m} root={formatted.root} remote={remote} />
			) : (
				<p className={s.body}>{m.plain || "No text body."}</p>
			)}
		</>
	);
}
function MessageFrame({ held, m, root, remote }: Props & { root: Element; remote: boolean }) {
	const { overlap } = useAction(held);
	const [frame, ready] = useState<HTMLIFrameElement>();
	const src = `${framePath}/${remote ? "external" : "local"}`;
	useEffect(() => {
		const doc = frame?.contentDocument;
		if (!frame || !doc || doc.location.pathname !== src) return;
		doc.documentElement.replaceWith(doc.importNode(root, true));
		const observer = new ResizeObserver(() => {
			frame.style.height = `${Math.min(16000, Math.max(90, doc.body.offsetHeight + 24))}px`;
		});
		observer.observe(doc.body);
		// Only referenced raster images of this exact message, using the same
		// authorized, size-limited part download as the attachments panel.
		const urls: string[] = [];
		let active = true;
		void (async () => {
			const images = Array.from(doc.querySelectorAll("img[data-cid]"));
			for (const file of m.files) {
				if (!active) return;
				if (!file.cid || !file.mime || !/^image\/(?:png|gif|jpe?g|webp|avif)$/i.test(file.mime)) continue;
				const matches = images.filter((img) => img.getAttribute("data-cid") === file.cid);
				if (!matches.length) continue;
				const r = await overlap((ctx) => held.can.read!.download({ id: m.id, part: file.part }, ctx));
				if (!active || r.kind !== "done" || !r.value.content) continue;
				const url = URL.createObjectURL(new Blob([new Uint8Array(r.value.content)], { type: file.mime }));
				urls.push(url);
				for (const img of matches) img.setAttribute("src", url);
			}
		})();
		return () => {
			active = false;
			observer.disconnect();
			for (const url of urls) URL.revokeObjectURL(url);
		};
	}, [frame, root, held, m, overlap, src]);
	return (
		<iframe
			title={remote ? "Formatted message · external content enabled" : "Formatted message · remote content blocked"}
			sandbox={sandbox}
			referrerPolicy="no-referrer"
			src={src}
			onLoad={(e) => ready(e.currentTarget)}
		/>
	);
}
