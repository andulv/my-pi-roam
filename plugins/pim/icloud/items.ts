import type { Request } from "./contract.ts";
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
