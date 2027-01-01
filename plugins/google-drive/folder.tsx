// A folder as Drive shows it: the way to it, and its files with owner, date and size.
import { Button, IconButton } from "@earendil-works/elanor-react";
import { bool, formatBytes, obj, oneOf, type Static, type ThingId } from "@earendil-works/pi-roam/v1";
import {
	ArrowDownwardIcon,
	ArrowUpwardIcon,
	ChevronRightIcon,
	CloseIcon,
	DeleteIcon,
	FolderOpenIcon,
	MoreHorizIcon,
	plugin,
	useMessages,
	usePageSlot,
} from "@earendil-works/pi-roam/v1/web";
import { Fragment, type KeyboardEvent, type MouseEvent, type ReactNode, useEffect, useState } from "react";
import { useActs } from "./acts.tsx";
import { Ask } from "./connect.tsx";
import type { File } from "./contract.ts";
import css from "./google.module.css";
import { FileIcon } from "./icons.tsx";
import { answerTo, entryOf, type Listings } from "./listings.ts";
import { messages } from "./messages.ts";
import { FOLDER, linkTo } from "./services.ts";

const COLUMNS = ["title", "owner", "modified", "size"] as const;
type Column = (typeof COLUMNS)[number];
const COLUMN_TEXT = { title: "name", owner: "owner", modified: "modified", size: "size" } as const;
const Order = obj({ by: oneOf(...COLUMNS), down: bool() });
/** Each person's own, on each device. */
const Sorted = plugin("catherder.google-drive").pageSlot<Static<typeof Order>>("order", {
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
	thing,
	actions,
	email,
	folder,
	listings,
	onPick,
	path,
}: {
	/** New and Refresh, shown here while there is no tree beside it. */
	readonly actions: ReactNode;
	readonly thing: ThingId;
	readonly email: string;
	readonly folder: File;
	readonly listings: Listings;
	readonly onPick: (file: File) => void;
	readonly path: readonly File[];
}) {
	const { t } = useMessages(messages);
	const [order, setOrder] = usePageSlot(Sorted, thing);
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
	const acts = useActs();
	const files = listing?.kind === "files" ? sorted(listing.files, order) : [];
	/** The entries selected, by ID, and the one a press with Shift goes on from. */
	const [marked, mark] = useState<ReadonlySet<string>>(new Set());
	const [last, setLast] = useState("");
	const selected = files.filter((file) => marked.has(entryOf(file)));
	const toggle = (file: File) => {
		const next = new Set(marked);
		if (!next.delete(entryOf(file))) next.add(entryOf(file));
		mark(next);
		setLast(entryOf(file));
	};
	const press = (event: MouseEvent, file: File) => {
		event.preventDefault();
		if (event.ctrlKey || event.metaKey) return toggle(file);
		if (!event.shiftKey) return acts.pick(event, file, onPick);
		const [from, to] = [files.findIndex((one) => entryOf(one) === last), files.indexOf(file)].sort((a, b) => a - b);
		mark(new Set([...marked, ...files.slice(Math.max(from ?? 0, 0), (to ?? 0) + 1).map(entryOf)]));
	};
	const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
		const at = files[Number((event.target as Element).closest("tr")?.dataset.at ?? -1)];
		const some = selected.length > 0 ? selected : at ? [at] : [];
		if (event.key === "Escape" && selected.length > 0) mark(new Set());
		else if (event.key === "Delete" && some.length > 0) acts.trash(some);
		else if (event.key === "F2" && some[0] && some.length === 1) acts.rename(some[0]);
		else if (event.key === "a" && (event.ctrlKey || event.metaKey)) mark(new Set(files.map(entryOf)));
		else return;
		event.preventDefault();
	};
	const sortBy = (by: Column) =>
		// Newest and largest first is what one looks for there.
		setOrder({ by, down: order.by === by ? !order.down : by === "modified" || by === "size" });
	return (
		<section className={css.folder} aria-label={folder.title}>
			<header className={css.path}>
				{selected.length > 0 ? (
					<div className={css.selection} role="toolbar" aria-label={t("selected", selected.length)}>
						<IconButton
							density="compact"
							aria-label={t("unselect")}
							title={t("unselect")}
							onClick={() => mark(new Set())}
						>
							<CloseIcon />
						</IconButton>
						<strong className={css.count}>{t("selected", selected.length)}</strong>
						{acts.write && (
							<>
								<Button
									hierarchy="tertiary"
									density="compact"
									iconStart={<FolderOpenIcon />}
									onClick={() => acts.move(selected)}
								>
									{t("move")}
								</Button>
								<Button
									hierarchy="tertiary"
									density="compact"
									iconStart={<DeleteIcon />}
									onClick={() => acts.trash(selected)}
								>
									{t("trash")}
								</Button>
							</>
						)}
						<IconButton
							density="compact"
							aria-label={t("actions")}
							title={t("actions")}
							onClick={({ currentTarget }) => acts.menu(selected, currentTarget)}
						>
							<MoreHorizIcon />
						</IconButton>
					</div>
				) : (
					<>
						<nav aria-label={t("path")}>
							{path
								.filter((one) => one.title !== "")
								.map((one, i, all) => (
									<Fragment key={one.id}>
										{i > 0 && <ChevronRightIcon />}
										{i === all.length - 1 ? (
											<strong title={one.title}>{one.title}</strong>
										) : (
											<button
												type="button"
												title={one.title}
												onClick={() => onPick(one)}
												{...acts.folderProps(one)}
											>
												{one.title}
											</button>
										)}
									</Fragment>
								))}
						</nav>
						<div className={css.actions}>{actions}</div>
					</>
				)}
			</header>
			<table data-selecting={selected.length > 0} onKeyDown={onKeyDown}>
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
					{files.map((file, at) => {
						const chosen = marked.has(entryOf(file));
						const some = chosen ? selected : [file];
						return (
							<tr key={entryOf(file)} data-at={at} data-selected={chosen} {...acts.folderProps(file)}>
								<td data-column="title">
									<div className={css.cell}>
										{/* In the icon's place while the pointer is on the row, or anything is selected. */}
										<input
											type="checkbox"
											checked={chosen}
											aria-label={t("select", file.title)}
											onChange={() => toggle(file)}
										/>
										{/* Its press covers the row. A link and no button: Firefox drags no button. */}
										<a
											href={linkTo(file)}
											title={file.title}
											{...acts.fileProps(file, some)}
											onClick={(event) => press(event, file)}
										>
											<FileIcon mimeType={file.mimeType} />
											<span>{file.title || t("untitled")}</span>
										</a>
										<IconButton
											className={css.more}
											density="compact"
											aria-label={t("actionsFor", file.title)}
											title={t("actions")}
											onClick={({ currentTarget }) => acts.menu(some, currentTarget)}
										>
											<MoreHorizIcon />
										</IconButton>
									</div>
								</td>
								<td data-column="owner" title={file.owner}>
									{file.owner === email ? t("me") : file.owner.split("@")[0]}
								</td>
								<td data-column="modified" title={file.modified && new Date(file.modified).toLocaleString()}>
									{dateOf(file.modified)}
								</td>
								<td data-column="size">{file.size > 0 ? formatBytes(file.size) : "—"}</td>
							</tr>
						);
					})}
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
