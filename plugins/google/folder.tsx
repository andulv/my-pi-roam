// A folder as Drive shows it: the way to it, and its files with owner, date and size.
import { Button } from "@earendil-works/elanor-react";
import { bool, formatBytes, obj, oneOf, type Static } from "@earendil-works/pi-roam/v1";
import {
	ArrowDownwardIcon,
	ArrowUpwardIcon,
	ChevronRightIcon,
	plugin,
	useMessages,
	usePageSlot,
} from "@earendil-works/pi-roam/v1/web";
import { Fragment, type ReactNode, useEffect } from "react";
import { Ask } from "./connect.tsx";
import type { File } from "./contract.ts";
import css from "./google.module.css";
import { FileIcon } from "./icons.tsx";
import { answerTo, type Listings } from "./listings.ts";
import { messages } from "./messages.ts";
import { FOLDER } from "./services.ts";

const COLUMNS = ["title", "owner", "modified", "size"] as const;
type Column = (typeof COLUMNS)[number];
const COLUMN_TEXT = { title: "name", owner: "owner", modified: "modified", size: "size" } as const;
const Order = obj({ by: oneOf(...COLUMNS), down: bool() });
/** Each person's own, on each device. */
const Sorted = plugin("catherder.google").pageSlot<Static<typeof Order>>("order", {
	initial: { by: "title", down: false },
	stored: { version: 1, schema: Order },
});

/** Folders first, whatever the order; names where that says nothing. */
function sorted(files: readonly File[], { by, down }: Static<typeof Order>): File[] {
	const names = (a: File, b: File) =>
		a.title.localeCompare(b.title, undefined, { numeric: true, sensitivity: "base" });
	const order = (a: File, b: File) =>
		by === "size" ? a.size - b.size : by === "title" ? 0 : a[by].localeCompare(b[by]);
	return [...files].sort(
		(a, b) =>
			Number(b.mimeType === FOLDER) - Number(a.mimeType === FOLDER) ||
			(order(a, b) || names(a, b)) * (down ? -1 : 1),
	);
}

/** "14:05" today, "25 Feb" this year, "14 Dec 2023" before, in the reader's language. */
function dateOf(modified: string): string {
	const date = new Date(modified);
	if (Number.isNaN(date.getTime())) return "";
	const now = new Date();
	if (date.toDateString() === now.toDateString())
		return date.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
	const year = date.getFullYear() === now.getFullYear() ? {} : ({ year: "numeric" } as const);
	return date.toLocaleDateString(undefined, { day: "numeric", month: "short", ...year });
}

export function FolderView({
	actions,
	email,
	folder,
	listings,
	onPick,
	path,
}: {
	/** New and Refresh, shown here while there is no tree beside it. */
	readonly actions: ReactNode;
	readonly email: string;
	readonly folder: File;
	readonly listings: Listings;
	readonly onPick: (file: File) => void;
	readonly path: readonly File[];
}) {
	const { t } = useMessages(messages);
	const [order, setOrder] = usePageSlot(Sorted);
	const { find, list } = listings;
	const listing = listings.folders[folder.id];
	useEffect(() => {
		if (!listing) list(folder.id);
	}, [listing, list, folder.id]);
	// An address leads straight into a folder: the ones above it are asked for one after the other.
	const unknown = path.find((one) => one.title === "")?.id;
	useEffect(() => {
		if (unknown) find(unknown);
	}, [unknown, find]);
	const files = listing?.kind === "files" ? sorted(listing.files, order) : [];
	const sortBy = (by: Column) =>
		// Newest and largest first is what one looks for there.
		setOrder({ by, down: order.by === by ? !order.down : by === "modified" || by === "size" });
	return (
		<section className={css.folder} aria-label={folder.title}>
			<header className={css.path}>
				<nav aria-label={t("path")}>
					{path
						.filter((one) => one.title !== "")
						.map((one, i, all) => (
							<Fragment key={one.id}>
								{i > 0 && <ChevronRightIcon />}
								{i === all.length - 1 ? (
									<strong title={one.title}>{one.title}</strong>
								) : (
									<button type="button" title={one.title} onClick={() => onPick(one)}>
										{one.title}
									</button>
								)}
							</Fragment>
						))}
				</nav>
				<div className={css.actions}>{actions}</div>
			</header>
			<table>
				<thead>
					<tr>
						{COLUMNS.map((column) => (
							<th
								key={column}
								data-column={column}
								aria-sort={order.by !== column ? undefined : order.down ? "descending" : "ascending"}
							>
								<button type="button" onClick={() => sortBy(column)}>
									{t(COLUMN_TEXT[column])}
									{order.by === column && (order.down ? <ArrowDownwardIcon /> : <ArrowUpwardIcon />)}
								</button>
							</th>
						))}
					</tr>
				</thead>
				<tbody>
					{files.map((file) => (
						<tr key={file.id}>
							<td data-column="title">
								{/* Its press covers the row. */}
								<button type="button" title={file.title} onClick={() => onPick(file)}>
									<FileIcon mimeType={file.mimeType} />
									<span>{file.title || t("untitled")}</span>
								</button>
							</td>
							<td data-column="owner" title={file.owner}>
								{file.owner === email ? t("me") : file.owner.split("@")[0]}
							</td>
							<td data-column="modified" title={file.modified && new Date(file.modified).toLocaleString()}>
								{dateOf(file.modified)}
							</td>
							<td data-column="size">{file.size > 0 ? formatBytes(file.size) : "—"}</td>
						</tr>
					))}
				</tbody>
			</table>
			<Unlisted folder={folder.id} listings={listings} as="div" />
		</section>
	);
}

/** What there is to say of a folder besides its files: that it loads, is empty, failed, or that Google asks first. */
export function Unlisted({
	as: Part,
	folder,
	listings,
}: {
	readonly as: "li" | "div";
	readonly folder: string;
	readonly listings: Listings;
}) {
	const { t } = useMessages(messages);
	const { again } = listings;
	const listing = listings.folders[folder];
	const note = (words: string) => <Part className={css.note}>{words}</Part>;
	if (!listing) return note(t("loading"));
	if (listing.kind === "files") {
		if (listing.more) return note(t("more"));
		return listing.files.length === 0 ? note(t("empty")) : null;
	}
	if (listing.kind === "ask")
		return (
			<Part>
				<Ask question={listing.question} onAnswer={(choice) => again(folder, answerTo(listing.question, choice))} />
			</Part>
		);
	return (
		<Part className={css.failed} role="alert">
			{listing.text}{" "}
			<Button hierarchy="tertiary" density="compact" onClick={() => again(folder)}>
				{t("retry")}
			</Button>
		</Part>
	);
}
