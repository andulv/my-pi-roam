// The tree: one line for each folder and file, from My Drive, Shared with me and the shared drives down.
import { ChevronRightIcon, ExpandMoreIcon, useMessages } from "@earendil-works/pi-roam/v1/web";
import { type CSSProperties, useEffect } from "react";
import { useActs } from "./acts.tsx";
import type { File } from "./contract.ts";
import { Unlisted } from "./folder.tsx";
import css from "./google.module.css";
import { FileIcon } from "./icons.tsx";
import { entryOf, type Listings, PLACES, type PlaceId, place } from "./listings.ts";
import { messages } from "./messages.ts";
import { FOLDER, linkTo } from "./services.ts";

type Shared = {
	readonly listings: Listings;
	readonly open: ReadonlySet<string>;
	readonly selected: string;
	readonly onPick: (file: File) => void;
	readonly onToggle: (id: string, on: boolean) => void;
	/** Folders alone. */
	readonly folders?: boolean;
};
const at = (level: number) => ({ "--level": level }) as CSSProperties;

export function Tree(shared: Shared) {
	const { t } = useMessages(messages);
	return (
		<ul>
			{(Object.keys(PLACES) as PlaceId[]).map((id) => (
				<Item key={id} {...shared} file={place(id, t)} above={[]} />
			))}
		</ul>
	);
}

function Item({ above, file, ...shared }: Shared & { readonly file: File; readonly above: readonly string[] }) {
	const { folders = false, listings, onPick, onToggle, selected } = shared;
	const acts = useActs();
	const { t } = useMessages(messages);
	const { list } = listings;
	const level = above.length;
	// A shortcut can lead back to a folder above it: that one doesn't open once more inside itself.
	const holds = file.mimeType === FOLDER && !above.includes(file.id);
	const open = holds && shared.open.has(file.id);
	const listing = listings.folders[file.id];
	const here = selected === file.id;
	useEffect(() => {
		if (open && !listing) list(file.id);
	}, [open, listing, list, file.id]);
	return (
		<li>
			<div className={css.entry} data-selected={here} style={at(level)} {...acts.folderProps(file)}>
				{holds ? (
					<button
						type="button"
						className={css.twist}
						aria-label={t(open ? "close" : "open", file.title)}
						onClick={() => onToggle(file.id, !open)}
					>
						{open ? <ExpandMoreIcon /> : <ChevronRightIcon />}
					</button>
				) : (
					<span className={css.twist} />
				)}
				{/* A link and no button: Firefox drags no button. A press with Ctrl opens it at Google. */}
				<a
					className={css.name}
					href={linkTo(file)}
					title={file.title}
					aria-current={here ? "true" : undefined}
					{...acts.fileProps(file)}
					onClick={(event) => {
						if (event.ctrlKey || event.metaKey || event.shiftKey) return;
						event.preventDefault();
						if (here && holds) onToggle(file.id, !open);
						else acts.pick(event, file, onPick);
					}}
				>
					<FileIcon mimeType={file.mimeType} />
					<span>{file.title || t("untitled")}</span>
				</a>
			</div>
			{open && (
				<ul style={at(level + 1)}>
					{listing?.kind === "files" &&
						listing.files
							.filter(({ mimeType }) => !folders || mimeType === FOLDER)
							.map((one) => <Item key={entryOf(one)} {...shared} file={one} above={[...above, file.id]} />)}
					<Unlisted folder={file.id} listings={listings} as="li" />
				</ul>
			)}
		</li>
	);
}
