// Adapted from Plain Desktop ImagesView, media-list, media-groups and MediaGridItem.
import { Button, IconButton, Input } from "@earendil-works/elanor-react";
import { formatBytes } from "@earendil-works/pi-roam/v1";
import {
	AppsIcon,
	ArrowBackIcon,
	CheckIcon,
	ErrorLine,
	ExpandMoreIcon,
	ImageIcon,
	Menu,
	RowNote,
	SearchIcon,
	useAction,
	usePopup,
	ViewAgendaIcon,
} from "@earendil-works/pi-roam/v1/web";
import { useEffect, useRef, useState } from "react";
import s from "./android.module.css";
import { type Client, useLoad } from "./client.ts";
import type { Photo, PhotoFilter } from "./contract.ts";
import { Download } from "./files-view.tsx";

const sorts = [
	["TAKEN_AT_DESC", "Group by date taken"],
	["UPDATED_AT_DESC", "Newest first"],
	["UPDATED_AT_ASC", "Oldest first"],
	["SIZE_DESC", "Largest first"],
	["SIZE_ASC", "Smallest first"],
	["NAME_ASC", "Name A–Z"],
	["NAME_DESC", "Name Z–A"],
] as const;
function Choice<T extends string>({
	value,
	options,
	change,
}: {
	value: T;
	options: readonly (readonly [T, string])[];
	change: (next: T) => void;
}) {
	const popup = usePopup();
	return (
		<Menu.Root popup={popup}>
			<Menu.Trigger render={<Button hierarchy="tertiary" density="compact" />}>
				{options.find((row) => row[0] === value)?.[1]}
				<ExpandMoreIcon />
			</Menu.Trigger>
			<Menu.Portal>
				<Menu.Positioner align="start" sideOffset={4}>
					<Menu.Popup className={s.options}>
						{options.map(([key, label]) => (
							<Menu.Item key={key} icon={key === value ? <CheckIcon /> : undefined} onClick={() => change(key)}>
								{label}
							</Menu.Item>
						))}
					</Menu.Popup>
				</Menu.Positioner>
			</Menu.Portal>
		</Menu.Root>
	);
}
export function Photos(client: Client) {
	const [input, type] = useState("");
	const [query, search] = useState("");
	const [sort, order] = useState<PhotoFilter["sort"]>("TAKEN_AT_DESC");
	const [album, choose] = useState("");
	const [list, toggle] = useState(false);
	const { data, error } = useLoad(client.held, (ctx) => client.manage.albums({}, ctx));
	const filter = { query, sort, album };
	return (
		<>
			<div className={s.line}>
				<form
					className={s.search}
					onSubmit={(e) => {
						e.preventDefault();
						search(input.trim());
					}}
				>
					<Input
						value={input}
						maxLength={160}
						onValueChange={(v) => {
							type(v);
							if (!v) search("");
						}}
						aria-label="Search photos"
						placeholder="Search photos"
					/>
					<IconButton hierarchy="tertiary" aria-label="Search" type="submit">
						<SearchIcon />
					</IconButton>
				</form>
				<div className={s.nav}>
					<Choice
						value={album}
						change={choose}
						options={[
							["", "All photos"],
							...(data ?? []).map((v) => [v.id, `${v.name} (${v.itemCount})`] as const),
						]}
					/>
					<Choice value={sort} change={order} options={sorts} />
					<IconButton
						hierarchy="tertiary"
						aria-label={list ? "Grid view" : "List view"}
						title={list ? "Grid view" : "List view"}
						onClick={() => toggle(!list)}
					>
						{list ? <AppsIcon /> : <ViewAgendaIcon />}
					</IconButton>
				</div>
			</div>
			<ErrorLine text={error} />
			<Gallery {...client} filter={filter} list={list} key={JSON.stringify(filter)} />
		</>
	);
}
type Item = Photo & { thumb: string };
const date = new Intl.DateTimeFormat(undefined, { weekday: "short", year: "numeric", month: "short", day: "numeric" });
function groups(items: Item[], grouped: boolean) {
	const map = new Map<string, Item[]>();
	for (const item of items) {
		const day = grouped ? date.format(new Date(item.takenAt || item.createdAt)) : "";
		const group = map.get(day);
		if (group) group.push(item);
		else map.set(day, [item]);
	}
	return Array.from(map);
}
function Gallery({ held, manage, filter, list }: Client & { filter: PhotoFilter; list: boolean }) {
	const [items, append] = useState<Item[]>([]);
	const [total, count] = useState<number>();
	const [index, select] = useState(-1);
	const { run, error, pending } = useAction(held);
	const sentinel = useRef<HTMLDivElement>(null);
	const [read] = useState(() => async (offset: number) => {
		const r = await run((ctx) => manage.photos({ offset, filter }, ctx));
		if (r.kind !== "done") return;
		const page = r.value.items.map((v, i) => ({ ...v, thumb: r.value.thumbs[i] }));
		append((prev) => prev.concat(page));
		count(page.length ? r.value.total : offset);
	});
	const more = total === undefined || items.length < total;
	useEffect(() => {
		const el = sentinel.current;
		if (!el || !more || pending || error || index >= 0) return;
		const observer = new IntersectionObserver(
			([entry]) => {
				if (entry.isIntersecting) {
					observer.disconnect();
					void read(items.length);
				}
			},
			{ rootMargin: "150px" },
		);
		observer.observe(el);
		return () => observer.disconnect();
	}, [items.length, read, more, pending, error, index]);
	const selected = items[index];
	if (selected)
		return (
			<>
				<div className={s.line}>
					<Button hierarchy="tertiary" onClick={() => select(-1)}>
						<ArrowBackIcon />
						Photos
					</Button>
					<div className={s.nav}>
						<Button hierarchy="secondary" disabled={!index} onClick={() => select(index - 1)}>
							Previous
						</Button>
						<Button hierarchy="secondary" disabled={index + 1 >= items.length} onClick={() => select(index + 1)}>
							Next
						</Button>
					</div>
				</div>
				<Picture held={held} manage={manage} key={selected.id} item={selected} />
			</>
		);
	return (
		<>
			<div>
				<strong>Photos {total !== undefined && `(${total.toLocaleString()})`}</strong>
				{!total && total !== undefined && (
					<RowNote>No matching photos. Check the filters and image access in PlainApp.</RowNote>
				)}
				{items.some((v) => !v.thumb) && (
					<RowNote>Some thumbnails are unavailable. Open an item for its full preview.</RowNote>
				)}
				{groups(items, filter.sort === "TAKEN_AT_DESC" && !filter.query).map(([day, entries]) => (
					<section className={s.group} key={day}>
						{day && <h3>{day}</h3>}
						<div className={list ? s.photoList : s.gallery}>
							{entries.map((item) => (
								<button
									className={list ? s.row : s.photo}
									type="button"
									key={item.id}
									title={item.title}
									onClick={() => select(items.indexOf(item))}
								>
									{item.thumb ? <img src={item.thumb} alt={item.title} /> : <ImageIcon />}
									{list ? (
										<span>
											{item.title}
											<small>
												{formatBytes(Number(item.size))} · {new Date(item.updatedAt).toLocaleString()}
											</small>
										</span>
									) : (
										<small>{formatBytes(Number(item.size))}</small>
									)}
								</button>
							))}
						</div>
					</section>
				))}
			</div>
			<ErrorLine text={error} />
			{more && (
				<div ref={sentinel}>
					{pending ? (
						<RowNote>Loading photos…</RowNote>
					) : (
						<Button hierarchy="secondary" onClick={() => void read(items.length)}>
							{error ? "Retry" : "Load more"}
						</Button>
					)}
				</div>
			)}
		</>
	);
}
function Picture({ held, manage, item }: Client & { item: Item }) {
	const { data, pending, error } = useLoad(held, (ctx) => manage.preview({ id: item.id }, ctx));
	return (
		<>
			<div className={s.line}>
				<span>
					{item.title}
					<RowNote>
						{new Date(item.takenAt || item.createdAt).toLocaleString()} · {formatBytes(Number(item.size))}
					</RowNote>
				</span>
				<Download held={held} manage={manage} size={Number(item.size)} path={item.path} />
			</div>
			<ErrorLine text={error} />
			{pending && <RowNote>Loading preview…</RowNote>}
			{(data || item.thumb) && <img className={s.preview} src={data || item.thumb} alt={item.title} />}
			<RowNote>{item.path}</RowNote>
		</>
	);
}
