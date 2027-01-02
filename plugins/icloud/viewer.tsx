import { useEffect, useRef, useState } from "react";
import s from "./cloud.module.css";
import { type Ask, bytes, type Item, kind, type Thumbs } from "./library.tsx";

type Props = {
	item: Item;
	save: (items: Item[]) => void;
	rows: Item[];
	partial: boolean;
	open: (i?: Item) => void;
	ask: Ask;
	download: (items: Item[], variant?: string) => Promise<void>;
	thumbs: Thumbs;
};
export function Viewer({ save, item, rows, partial, open, ask, download, thumbs }: Props) {
	const [details, info] = useState(false);
	const index = rows.indexOf(item);
	const dialog = useRef<HTMLDialogElement>(null);
	const prev = () => {
		if (index > 0) open(rows[index - 1]);
	};
	const next = () => {
		if (index >= 0 && index < rows.length - 1) open(rows[index + 1]);
	};
	useEffect(() => {
		const el = dialog.current;
		el?.showModal();
		return () => el?.close();
	}, []);
	return (
		<dialog
			className={s.viewer}
			ref={dialog}
			onCancel={() => open()}
			onKeyDown={(e) => {
				if (e.target instanceof HTMLVideoElement) return;
				if (e.key === "ArrowLeft") prev();
				if (e.key === "ArrowRight") next();
				if (e.key === "i") info(!details);
			}}
		>
			<header>
				<button type="button" onClick={() => open()}>
					‹ Back
				</button>
				<strong title={item.name}>{item.name}</strong>
				<span className={s.space} />
				<button type="button" aria-pressed={details} onClick={() => info(!details)}>
					Info
				</button>
				<button type="button" onClick={() => save([item])}>
					Save to project…
				</button>
				<button type="button" onClick={() => download([item])}>
					Download
				</button>
			</header>
			<div className={s.stage}>
				<Media key={item.key} item={item} ask={ask} thumb={thumbs.cache.get(item.key)} />
				{details && (
					<aside>
						<h3>{item.name}</h3>
						<dl>
							{[
								["Type", kind(item)],
								["Original", bytes(item.size)],
								["Dimensions", item.dimensions],
								["Orientation", item.orientation?.toString()],
								[item.photo ? "Taken (UTC)" : "Modified (UTC)", item.date],
								["Added (UTC)", item.added],
								["Changed (UTC)", item.changed],
								["Last opened (UTC)", item.lastOpen],
								["Favorite", item.favorite ? "Yes" : ""],
								["Likes", item.likes?.toString()],
								[
									"Coordinates",
									item.latitude != null && item.longitude != null ? `${item.latitude}, ${item.longitude}` : "",
								],
							].map(([label, value]) =>
								value ? (
									<div key={label}>
										<dt>{label}</dt>
										<dd>{value}</dd>
									</div>
								) : null,
							)}
						</dl>
						{item.photo && <Resources key={item.key} item={item} ask={ask} download={download} />}
					</aside>
				)}
			</div>
			<footer>
				<button type="button" disabled={index <= 0} onClick={prev}>
					← Previous
				</button>
				<small>
					{index + 1} / {rows.length}
					{partial && " loaded"} · {bytes(item.size)}
				</small>
				<button type="button" disabled={index >= rows.length - 1} onClick={next}>
					Next →
				</button>
			</footer>
		</dialog>
	);
}
function Media({ item, ask, thumb }: { item: Item; ask: Ask; thumb?: string }) {
	const [src, show] = useState(""),
		[text, read] = useState(""),
		[status, note] = useState("Loading…"),
		[zoom, enlarge] = useState(false);
	const [op, change] = useState<"preview" | "play" | "full">("preview");
	const video = op === "play" || (!item.photo && /\.(mov|webm|mp4|m4v)$/i.test(item.name)),
		raster = /\.(jpe?g|gif|bmp|webp|png|avif)$/i.test(item.name),
		plain = !item.photo && /\.(txt|csv|md|json|log|xml|yml|yaml|js|ts|html|css)$/i.test(item.name);
	useEffect(() => {
		let live = true,
			url = "";
		show("");
		enlarge(false);
		note("Loading…");
		async function run() {
			if (!video && !item.photo && !raster && !plain) {
				note("No preview. Download to open this file.");
				return;
			}
			const parts: ArrayBuffer[] = [];
			let r = await ask({ op, key: item.key });
			while (live) {
				if (r.data === undefined) {
					note(r.error || "Preview unavailable");
					return;
				}
				const bin = atob(r.data),
					part = new Uint8Array(bin.length);
				for (let i = 0; i < bin.length; i++) part[i] = bin.charCodeAt(i);
				parts.push(part.buffer);
				if (!r.chunk) break;
				r = await ask({ op: "chunk", key: r.key });
			}
			if (!live) return;
			const blob = new Blob(parts, { type: video ? "video/mp4" : plain ? "text/plain" : "image/jpeg" });
			if (plain) {
				const value = await blob.slice(0, 500000).text();
				if (live) read(value);
			} else {
				url = URL.createObjectURL(blob);
				show(url);
			}
			note(plain && blob.size > 500000 ? "First 500 KB" : "");
		}
		const timer = setTimeout(() => void run(), 65);
		return () => {
			live = false;
			clearTimeout(timer);
			if (url) URL.revokeObjectURL(url);
		};
	}, [ask, item, op, plain, raster, video]);
	return (
		<section className={s.media}>
			<div className={s.canvas}>
				{text ? (
					<pre>{text}</pre>
				) : video && src ? (
					<video
						controls
						playsInline
						src={src}
						onError={() => note("This video format is not supported by your browser.")}
					>
						<track kind="captions" />
					</video>
				) : !video && (src || thumb) ? (
					<button
						type="button"
						className={zoom ? s.zoom : s.fit}
						onClick={() => enlarge(!zoom)}
						title="Toggle zoom"
					>
						<img alt={item.name} src={src || thumb} onError={() => note("Image preview unavailable.")} />
					</button>
				) : null}
			</div>
			<div className={s.actions}>
				{status && <output>{status}</output>}
				{item.photo && raster && !item.movie && op === "preview" && (
					<button type="button" onClick={() => change("full")}>
						Full resolution
					</button>
				)}
				{item.photo && (item.live || item.movie) && op !== "play" && (
					<button type="button" onClick={() => change("play")}>
						▶ Play
					</button>
				)}
				{op !== "preview" && (
					<button type="button" onClick={() => change("preview")}>
						Preview
					</button>
				)}
			</div>
		</section>
	);
}

const variants: Record<string, string> = {
	original_video: "Live Photo motion",
	alternative: "Alternate original",
	medium: "Medium",
	sidecar: "Adjustments",
	thumb: "Thumbnail",
	medium_video: "Medium video",
	thumb_video: "Small video",
	medium_image: "Poster",
	thumb_image: "Poster thumbnail",
};
function Resources({ item, ask, download }: Pick<Props, "item" | "ask" | "download">) {
	const [parts, set] = useState<Item[]>([]);
	useEffect(() => {
		let active = true;
		void ask({ op: "resources", key: item.key }).then((r) => {
			if (active) set(r.rows || []);
		});
		return () => {
			active = false;
		};
	}, [ask, item.key]);
	return parts.length ? (
		<div className={s.resources}>
			<strong>Download versions</strong>
			{parts.map((p) => (
				<button key={p.key} title={p.name} type="button" onClick={() => download([item], p.key)}>
					{variants[p.key] || p.key}
					<small>{[p.dimensions, bytes(p.size)].filter(Boolean).join(" · ")}</small>
				</button>
			))}
		</div>
	) : null;
}
