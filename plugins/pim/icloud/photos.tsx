import { ImageIcon } from "@earendil-works/pi-roam/v1/web";
import { memo, useEffect, useRef, useState } from "react";
import s from "./cloud.module.css";
import type { Ask, Item } from "./items.ts";
// Each view owns its cache and queue. A scroll past a tile cancels work not yet started.
export function thumbnails(ask: Ask) {
	const cache = new Map<string, string>();
	let active = 0;
	const jobs = new Set<() => Promise<void>>();
	function pump() {
		while (active < 5 && jobs.size) {
			const job = jobs.values().next().value!;
			jobs.delete(job);
			active++;
			void job().finally(() => {
				active--;
				pump();
			});
		}
	}
	return {
		cache,
		add(key: string, set: (v: string) => void) {
			let live = true;
			const job = async () => {
				const r = await ask({ op: "thumb", key });
				if (!r.data) return;
				const src = `data:image/jpeg;base64,${r.data}`;
				cache.set(key, src);
				if (cache.size > 240) cache.delete(cache.keys().next().value!);
				if (live) set(src);
			};
			jobs.add(job);
			pump();
			return () => {
				live = false;
				jobs.delete(job);
			};
		},
	};
}
export type Thumbs = ReturnType<typeof thumbnails>;
export const Thumb = memo(function Thumb({ item, thumbs }: { item: Item; thumbs: Thumbs }) {
	const ref = useRef<HTMLSpanElement>(null);
	const [src, set] = useState(thumbs.cache.get(item.key));
	useEffect(() => {
		let cancel: (() => void) | undefined;
		const observer = new IntersectionObserver(
			([entry]) => {
				if (entry?.isIntersecting) {
					const saved = thumbs.cache.get(item.key);
					if (saved) set(saved);
					else cancel = thumbs.add(item.key, set);
				} else {
					cancel?.();
					set(undefined);
				}
			},
			{ rootMargin: "200px" },
		);
		if (ref.current) observer.observe(ref.current);
		return () => {
			observer.disconnect();
			cancel?.();
		};
	}, [item.key, thumbs]);
	return (
		<span className={s.tile} ref={ref}>
			{src ? <img decoding="async" src={src} alt="" /> : <ImageIcon />}
		</span>
	);
});
export function Albums({
	albums,
	album,
	choose,
	shared,
	loadShared,
}: {
	shared: string;
	loadShared: () => void;
	albums: Item[];
	album: Item;
	choose: (a: Item) => void;
}) {
	const [query, set] = useState("");
	const matches = albums.filter((a) => a.name.toLowerCase().includes(query.toLowerCase()));
	return (
		<aside className={s.albums}>
			<input
				type="search"
				aria-label="Filter the loaded album list locally"
				placeholder="Filter albums locally"
				value={query}
				onChange={(e) => set(e.target.value)}
			/>
			{query && <small>Local album filter</small>}
			{["Shared", "Collections", "Albums"].map((section) => {
				const group = matches.filter((a) => (a.shared ? "Shared" : a.smart ? "Collections" : "Albums") === section);
				return (
					<div key={section}>
						{section === "Shared" ? (
							<>
								<button type="button" onClick={loadShared} disabled={shared === "Loading…"}>
									{shared ? "Refresh shared" : "Browse shared…"}
								</button>
								{shared && <small>{shared}</small>}
							</>
						) : (
							<small>{section === "Collections" ? "Collections" : `Albums · ${group.length}`}</small>
						)}
						{Object.entries(Object.groupBy(group, (a) => a.parent || "")).map(([folder, children]) => {
							const buttons = children?.map((a) => (
								<button
									key={a.key}
									type="button"
									aria-pressed={album.key === a.key}
									title={a.name}
									onClick={() => choose(a)}
								>
									{folder ? a.name.slice(folder.length + 1) : a.name}
									{a.public ? " · Public" : ""}
								</button>
							));
							return folder ? (
								<details key={folder} open={!!query || folder === album.parent}>
									<summary title={folder}>{folder.split("/").join(" › ")}</summary>
									{buttons}
								</details>
							) : (
								<div key="root">{buttons}</div>
							);
						})}
					</div>
				);
			})}
		</aside>
	);
}
