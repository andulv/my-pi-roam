import type { WorkspaceId } from "@earendil-works/pi-roam/v1";
import { DraftIcon, FolderIcon, ImageIcon, RefreshIcon } from "@earendil-works/pi-roam/v1/web";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import s from "./cloud.module.css";
import type { Request } from "./contract.ts";
import { Save } from "./save.tsx";
import { type Extra, Navigation, type Page, Services, Settings } from "./services.tsx";
import { Viewer } from "./viewer.tsx";
export type Item = {
	key: string;
	name: string;
	folder?: boolean;
	photo?: boolean;
	text?: boolean;
	date?: string;
	added?: string;
	changed?: string;
	lastOpen?: string;
	size?: number;
	dimensions?: string;
	movie?: boolean;
	orientation?: number;
	favorite?: boolean;
	live?: boolean;
	latitude?: number;
	longitude?: number;
	dated?: boolean;
	parent?: string;
	smart?: boolean;
	shared?: boolean;
	fixed?: boolean;
	public?: boolean;
	likes?: number;
};
export type Query = Request | { op: "link"; keys: string[]; variant?: string };
export type Result = {
	state?: string;
	notice?: string;
	error?: string;
	rows?: Item[];
	data?: string;
	text?: string;
	chunk?: boolean;
	more?: string;
	key?: string;
	url?: string;
	total?: number;
};
export type Ask = (q: Query) => Promise<Result>;
export function bytes(n?: number) {
	if (n == null) return "—";
	const scale = Math.min(4, Math.floor(Math.log(Math.max(1, n)) / Math.log(1024)));
	return `${+(n / 1024 ** scale).toFixed(1)} ${["B", "KiB", "MiB", "GiB", "TiB"][scale]}`;
}
export function kind(i: Item) {
	return i.folder
		? "Folder"
		: i.live
			? "Live Photo"
			: i.movie
				? "Video"
				: i.photo
					? "Photo"
					: i.name.split(".").at(-1)?.toUpperCase() || "File";
}
const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
const all: Item = { key: "", name: "Library", dated: true, smart: true };
const empty: Item[] = [];
const typeMatch = (i: Item, type: string) => {
	switch (type) {
		case "folders":
			return i.folder;
		case "files":
			return !i.folder;
		default:
			return true;
	}
};
export function sortItems(items: Item[], sort: string) {
	if (sort === "native") return items;
	const sign = sort.startsWith("-") ? -1 : 1,
		field = sort.replace("-", "");
	return [...items].sort(
		(a, b) =>
			Number(!!b.folder) - Number(!!a.folder) ||
			sign *
				(field === "size"
					? (a.size || 0) - (b.size || 0)
					: field === "name"
						? collator.compare(a.name, b.name)
						: field === "type"
							? collator.compare(kind(a), kind(b))
							: (field === "added" ? a.added || "" : a.date || "").localeCompare(
									field === "added" ? b.added || "" : b.date || "",
								)),
	);
}
// Each view owns its cache and queue. A scroll past a tile cancels work not yet started.
function thumbnails(ask: Ask) {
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
const Thumb = memo(function Thumb({ item, thumbs }: { item: Item; thumbs: Thumbs }) {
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
function Albums({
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
type Listing = { rows: Item[]; more?: string; total?: number };
const blank = { rows: empty };
export function Library({
	workspace,
	ask,
	disconnect,
	expired,
	extra,
}: {
	workspace: WorkspaceId;
	extra?: Extra | undefined;
	ask: Ask;
	disconnect: () => void;
	expired: () => void;
}) {
	const [settings, configure] = useState(false);
	const [page, show] = useState<Page>("photos");
	const media = page === "drive" || page === "photos";
	const [downloadError, reportDownload] = useState("");
	const [driveVisited, visitDrive] = useState(false);
	const download = useCallback(
		async (items: Item[], variant = "original") => {
			reportDownload("");
			const r = await ask({ op: "link", keys: items.map((i) => i.key), variant });
			if (!r.url) {
				reportDownload(r.error || "Could not start download.");
				return;
			}
			const a = document.createElement("a");
			a.href = r.url;
			a.download = items.length > 1 ? "iCloud.zip" : items[0]?.name || "Original";
			document.body.append(a);
			a.click();
			a.remove();
		},
		[ask],
	);
	const browser = { workspace, ask, download, expired };
	return (
		<div className={s.shell}>
			{settings && <Settings ask={extra} disconnect={disconnect} close={() => configure(false)} />}
			<div hidden={settings} className={s.pages}>
				<Navigation
					settings={() => configure(true)}
					page={page}
					services={!!extra}
					change={(p) => {
						if (p === "drive") visitDrive(true);
						reportDownload("");
						show(p);
					}}
				/>
				{downloadError && <p role="alert">{downloadError}</p>}
				{!media && extra ? <Services key={page} page={page} ask={extra} download={download} /> : null}
				<FilesView {...browser} photos active={page === "photos"} />
				{driveVisited && <FilesView {...browser} photos={false} active={page === "drive"} />}
			</div>
		</div>
	);
}

// Each browser owns its selection, filters, scroll position and paging cursor. Drive mounts on first visit.
const FilesView = memo(function FilesView({
	photos,
	active: shown,
	workspace,
	ask,
	download,
	expired,
}: {
	photos: boolean;
	active: boolean;
	workspace: WorkspaceId;
	ask: Ask;
	download: (items: Item[], variant?: string) => Promise<void>;
	expired: () => void;
}) {
	const [saving, save] = useState<Item[]>();
	const onExpired = useRef(expired);
	onExpired.current = expired;
	const [album, pick] = useState(all),
		[albums, choices] = useState([all]),
		[rail, toggle] = useState(false),
		[path, trail] = useState<Item[]>([]);
	const [shared, setShared] = useState<Item[]>([]),
		[sharedStatus, report] = useState("");
	async function loadShared() {
		report("Loading…");
		const r = await ask({ op: "shared", refresh: true });
		const items = r.rows || [];
		setShared(items);
		report(r.error || r.notice || (items.length ? `Shared · ${items.length}` : "No shared collections"));
		return items;
	}
	const [type, filter] = useState(""),
		[sort, sortBy] = useState(photos ? "native" : "name"),
		[order, direction] = useState<"asc" | "desc" | "native">("native");
	const [grid, layout] = useState(photos),
		[size, resize] = useState(148),
		[dates, range] = useState(["", ""]),
		[options, expand] = useState(false);
	const [listing, list] = useState<Listing>(blank),
		[cachedPage, fromCache] = useState(false),
		[busy, wait] = useState(false),
		[error, fail] = useState(""),
		[albumError, warn] = useState("");
	const [selected, mark] = useState<Set<string>>(new Set()),
		[selecting, mode] = useState(false),
		[view, open] = useState<Item>();
	const anchor = useRef(""),
		request = useRef(0),
		scroll = useRef<HTMLDivElement>(null),
		shell = useRef<HTMLDivElement>(null);
	const thumbs = useMemo(() => thumbnails(ask), [ask]);
	const collection = useCallback(
		async (refresh = false) => {
			const r = await ask({ op: "albums", refresh });
			warn(r.error || "");
			if (r.rows) {
				const items = [all, ...sortItems(r.rows, "name")];
				choices(items);
				return items;
			}
			return [all];
		},
		[ask],
	);
	// Keep a few recently visited collections, including each one's paging cursor.
	const pages = useRef(new Map<string, { listing: Listing; time: number; scroll: number }>());
	const active = useRef("");
	const fetchRows = useCallback(
		async (q: Query) => {
			const id = ++request.current;
			const more = q.op === "next";
			const pageKey = more
				? active.current
				: q.op === "browse"
					? JSON.stringify([q.key || "", q.order || "native", q.start || "", q.end || ""])
					: "";
			const previous = pages.current.get(active.current);
			if (previous) previous.scroll = scroll.current?.scrollTop || 0;
			active.current = pageKey;
			wait(true);
			fail("");
			if (!more) {
				list(blank);
				fromCache(false);
				scroll.current?.scrollTo(0, 0);
				mark(new Set());
				mode(false);
				anchor.current = "";
				const cached = pages.current.get(pageKey);
				if (cached && Date.now() - cached.time < 180000) {
					list(cached.listing);
					fromCache(true);
					wait(false);
					requestAnimationFrame(() => {
						if (id === request.current) scroll.current?.scrollTo(0, cached.scroll);
					});
					return;
				}
			}
			const r = await ask(q);
			if (id !== request.current) return;
			if (r.state === "login") {
				onExpired.current();
				return;
			}
			if (r.error) fail(r.error);
			if (r.rows) {
				const rows = more && previous ? [...previous.listing.rows, ...r.rows] : r.rows;
				const total = more ? previous?.listing.total : r.total;
				const listing = { rows, total, more: total && rows.length >= total ? undefined : r.more };
				if (pageKey) {
					pages.current.delete(pageKey);
					pages.current.set(pageKey, { listing, time: Date.now(), scroll: 0 });
					if (pages.current.size > 6) pages.current.delete(pages.current.keys().next().value!);
				}
				list(listing);
			}
			wait(false);
		},
		[ask],
	);
	useEffect(() => {
		if (!photos) {
			void fetchRows({ op: "drive" });
			return;
		}
		void fetchRows({ op: "browse" });
		void collection();
		const el = shell.current;
		if (!el) return;
		let wide = el.clientWidth > 650;
		toggle(wide);
		const observer = new ResizeObserver(() => {
			if (el.clientWidth && wide !== el.clientWidth > 650) {
				wide = el.clientWidth > 650;
				toggle(wide);
			}
		});
		observer.observe(el);
		return () => observer.disconnect();
	}, [fetchRows, collection, photos]);
	const { rows, more, total } = listing;
	const visible = useMemo(
		() => sortItems(type ? rows.filter((i) => typeMatch(i, type)) : rows, sort),
		[rows, sort, type],
	);
	const chosen = useMemo(() => rows.filter((i) => selected.has(i.key)), [rows, selected]);
	const summary = chosen.length ? chosen : visible;
	const sizeSummary = useMemo(() => {
		let known = 0,
			total = 0,
			missing = false;
		for (const item of summary) {
			if (item.folder) continue;
			if (item.size == null) missing = true;
			else {
				known++;
				total += item.size;
			}
		}
		return known ? ` · ${bytes(total)}${missing ? " known" : ""}` : "";
	}, [summary]);
	function drive(p: Item[], refresh = false) {
		if (!refresh) filter("");
		trail(p);
		void fetchRows({ op: "drive", key: p.at(-1)?.key, refresh });
	}
	function choose(a: Item) {
		sortBy("native");
		range(["", ""]);
		direction("native");
		pick(a);
		if ((shell.current?.clientWidth || 0) <= 650) toggle(false);
		void fetchRows({ op: "browse", key: a.key });
	}
	async function refresh() {
		if (!photos) return drive(path, true);
		wait(true);
		const id = ++request.current;
		const options = album.shared ? await loadShared() : await collection(true);
		if (request.current !== id) return;
		pages.current.clear();
		const a = options.find((i) => i.key === album.key) || all;
		pick(a);
		void fetchRows({ op: "browse", key: a.key, order, start: dates[0], end: dates[1] });
	}
	function select(i: Item, shift: boolean) {
		const n = new Set(selected);
		const from = visible.findIndex((a) => a.key === anchor.current),
			to = visible.indexOf(i);
		if (shift && from >= 0) {
			for (const item of visible.slice(Math.min(from, to), Math.max(from, to) + 1))
				if (!item.folder && n.size < 200) n.add(item.key);
		} else if (n.has(i.key)) n.delete(i.key);
		else if (n.size < 200) n.add(i.key);
		else fail("Select up to 200 items per ZIP.");
		anchor.current = i.key;
		mark(n);
		mode(true);
	}
	const next = () => {
		if (more && !busy) void fetchRows({ op: "next", key: more });
	};
	const selectedSort = sort === "native" && photos ? `server:${order}` : sort;
	const filtered = !!type;
	const scope = photos ? "Local · loaded items only" : "Local · current folder";
	return (
		<>
			<div className={s.body} ref={shell} style={shown ? undefined : { display: "none" }}>
				{photos && rail && (
					<>
						<button type="button" className={s.dismiss} aria-label="Close albums" onClick={() => toggle(false)} />
						<Albums
							shared={sharedStatus}
							loadShared={loadShared}
							albums={[...albums, ...shared]}
							album={album}
							choose={choose}
						/>
					</>
				)}
				<div className={s.main}>
					<nav>
						{photos ? (
							<>
								<button type="button" onClick={() => toggle(!rail)} aria-pressed={rail}>
									Albums
								</button>
								<strong title={album.name}>{album.name}</strong>
							</>
						) : (
							<>
								<button type="button" onClick={() => drive([])}>
									iCloud Drive
								</button>
								{path.map((i, n) => (
									<button type="button" key={i.key} onClick={() => drive(path.slice(0, n + 1))}>
										› {i.name}
									</button>
								))}
							</>
						)}
						<span className={s.space} />
						<button type="button" aria-label="Refresh" title="Refresh" onClick={refresh} disabled={busy}>
							<RefreshIcon />
						</button>
						<button
							type="button"
							aria-pressed={selecting}
							onClick={() => {
								mode(!selecting);
								anchor.current = "";
								mark(new Set());
							}}
						>
							{selecting ? "Done" : "Select"}
						</button>
						<button type="button" onClick={() => layout(!grid)}>
							{grid ? "List" : "Grid"}
						</button>
					</nav>
					{!selecting && (
						<div className={s.tools}>
							<small>{photos && sort === "native" ? "iCloud order" : scope}</small>
							<select
								value={selectedSort}
								aria-label="Sort"
								onChange={(e) => {
									const v = e.target.value;
									if (v.startsWith("server:")) {
										const by = v.split(":")[1] as typeof order;
										sortBy("native");
										if (by !== order) {
											direction(by);
											void fetchRows({
												op: "browse",
												key: album.key,
												order: by,
												start: dates[0],
												end: dates[1],
											});
										}
									} else sortBy(v);
								}}
							>
								{photos && (
									<optgroup label="iCloud · full collection">
										<option value="server:native">
											{dates.some(Boolean) ? "Date range" : album.key ? "Album order" : "Newest first"}
										</option>
										{!album.fixed && !dates.some(Boolean) && (
											<>
												<option value="server:asc">
													{album.key && !album.dated ? "Forward" : "Oldest first"}
												</option>
												{album.key && (
													<option value="server:desc">{album.dated ? "Newest first" : "Reverse"}</option>
												)}
											</>
										)}
									</optgroup>
								)}
								<optgroup label={scope}>
									<option value="name">Name A–Z</option>
									<option value="-name">Name Z–A</option>
									{(!photos || dates.some(Boolean) || !album.dated) && (
										<>
											<option value="-date">{photos ? "Taken ↓" : "Modified ↓"}</option>
											<option value="date">{photos ? "Taken ↑" : "Modified ↑"}</option>
										</>
									)}
									{photos && <option value="-added">Added ↓</option>}
									<option value="-size">Largest</option>
									<option value="size">Smallest</option>
									<option value="type">Type</option>
								</optgroup>
							</select>
							<button
								type="button"
								aria-pressed={options || !!type || dates.some(Boolean)}
								onClick={() => expand(!options)}
							>
								Filters
							</button>
						</div>
					)}
					{options && !selecting && (
						<div className={s.tools}>
							{photos ? (
								<label>
									iCloud collection{" "}
									<select
										aria-label="iCloud collection"
										value={album.key}
										onChange={(e) => {
											const a = [...albums, ...shared].find((i) => i.key === e.target.value);
											if (a) choose(a);
										}}
									>
										{[...albums, ...shared].map((i) => (
											<option key={i.key} value={i.key}>
												{i.name}
											</option>
										))}
									</select>
								</label>
							) : (
								<label>
									Local filter · current folder{" "}
									<select
										aria-label="Local filter for current folder"
										value={type}
										onChange={(e) => filter(e.target.value)}
									>
										<option value="">All types</option>
										<option value="folders">Folders</option>
										<option value="files">Files</option>
									</select>
								</label>
							)}
							{grid && (
								<input
									type="range"
									aria-label="Tile size"
									min={90}
									max={280}
									step={10}
									value={size}
									onChange={(e) => resize(Number(e.target.value))}
								/>
							)}
							{photos && album.dated && (
								<form
									key={album.key}
									className={s.dates}
									onSubmit={(e) => {
										e.preventDefault();
										const data = new FormData(e.currentTarget);
										const start = String(data.get("start")),
											end = String(data.get("end"));
										if (start && end && start > end) {
											fail("Choose an end date after the start.");
											return;
										}
										range([start, end]);
										direction("native");
										sortBy("native");
										void fetchRows({ op: "browse", key: album.key, start, end });
									}}
								>
									<small>iCloud dates</small>
									<input aria-label="From" type="date" name="start" defaultValue={dates[0]} />–
									<input aria-label="Through" type="date" name="end" defaultValue={dates[1]} />
									<button type="submit">Apply</button>
								</form>
							)}
							<button
								type="button"
								onClick={() => {
									filter("");
									expand(false);
									if (photos) choose(all);
								}}
							>
								Reset
							</button>
						</div>
					)}
					{selecting && (
						<div className={s.tools}>
							<button
								type="button"
								onClick={() =>
									mark(
										new Set(
											visible
												.filter((i) => !i.folder)
												.slice(0, 200)
												.map((i) => i.key),
										),
									)
								}
							>
								{visible.length > 200 ? "Select first 200" : "Select loaded"}
							</button>
							<button
								type="button"
								disabled={!chosen.length}
								onClick={() => {
									mark(new Set());
									anchor.current = "";
								}}
							>
								Clear
							</button>
							<button
								type="button"
								disabled={!chosen.length}
								className={s.primary}
								onClick={() => download(chosen)}
							>
								Download{chosen.length > 1 ? " ZIP" : ""}
							</button>
							<button type="button" disabled={!chosen.length} onClick={() => save(chosen)}>
								Save to project…
							</button>
						</div>
					)}
					<div className={s.stats}>
						<span>
							{chosen.length
								? `${chosen.length} selected`
								: `${filtered ? `${visible.length} matching · ` : ""}${rows.length.toLocaleString()}${total ? ` of ${total.toLocaleString()}` : ""} ${more ? "loaded" : rows.length === 1 ? "item" : "items"}`}
							{sizeSummary}
							{dates.some(Boolean) && ` · ${dates[0] || "…"} – ${dates[1] || "…"}`}
							{cachedPage && " · Cached view"}
							{filtered && " · Local folder filter"}
						</span>
						{busy && <output>Loading…</output>}
					</div>
					{(error || (photos && albumError)) && <p role="alert">{error || albumError}</p>}
					<div className={s.scroll} ref={scroll}>
						{!busy && !visible.length && !error && (
							<p>{filtered ? "No matches in loaded items." : "No items."}</p>
						)}
						<div
							className={grid ? s.grid : s.rows}
							style={
								grid ? { gridTemplateColumns: `repeat(auto-fill,minmax(min(${size}px,100%),1fr))` } : undefined
							}
						>
							{visible.map((i) => (
								<button
									type="button"
									key={i.key}
									aria-label={i.name}
									aria-pressed={selected.has(i.key)}
									title={`${i.name} · ${i.date || ""} · ${bytes(i.size)}`}
									onClick={(e) => {
										if (i.folder) drive([...path, i]);
										else if (selecting || e.metaKey || e.ctrlKey || e.shiftKey) select(i, e.shiftKey);
										else open(i);
									}}
								>
									{i.photo ? <Thumb item={i} thumbs={thumbs} /> : i.folder ? <FolderIcon /> : <DraftIcon />}
									{(!grid || !photos) && <span className={s.name}>{i.name}</span>}
									{!grid && (
										<>
											<small>{i.date?.slice(0, 10)}</small>
											<small>{i.folder ? "" : bytes(i.size)}</small>
										</>
									)}
									{grid && photos && (i.favorite || i.movie || i.live) && (
										<span className={s.badge}>
											{i.favorite ? "♥ " : ""}
											{i.movie ? "▶" : i.live ? "LIVE" : ""}
										</span>
									)}
									{selecting && !i.folder && <span className={s.check}>{selected.has(i.key) ? "✓" : ""}</span>}
								</button>
							))}
						</div>
						{more && (
							<button type="button" disabled={busy} className={s.more} onClick={next}>
								Load more
							</button>
						)}
					</div>
				</div>
			</div>
			{saving && (
				<Save
					workspace={workspace}
					items={saving}
					ask={ask}
					close={() => save(undefined)}
					opened={() => {
						save(undefined);
						open(undefined);
					}}
				/>
			)}
			{view && (
				<Viewer
					save={save}
					item={view}
					rows={visible.filter((i) => !i.folder)}
					partial={!!more}
					open={open}
					ask={ask}
					download={download}
					thumbs={thumbs}
				/>
			)}
		</>
	);
});
