// The tree: one line for each folder and file, from My Drive, Shared with me and the shared drives down.
import { ChevronRightIcon, ExpandMoreIcon, useMessages } from "@earendil-works/pi-roam/v1/web";
import { type CSSProperties, useEffect } from "react";
import type { File } from "./contract.ts";
import { Unlisted } from "./folder.tsx";
import css from "./google.module.css";
import { FileIcon } from "./icons.tsx";
import { type Listings, PLACES, type PlaceId, place } from "./listings.ts";
import { messages } from "./messages.ts";
import { FOLDER } from "./services.ts";

type Shared = {
	readonly listings: Listings;
	readonly open: ReadonlySet<string>;
	readonly selected: string;
	readonly onPick: (file: File) => void;
	readonly onToggle: (id: string, on: boolean) => void;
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
	const { listings, onPick, onToggle, selected } = shared;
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
			<div className={css.entry} data-selected={here} style={at(level)}>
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
				<button
					type="button"
					className={css.name}
					title={file.title}
					aria-current={here ? "true" : undefined}
					{...(holds ? { "aria-expanded": open } : {})}
					onClick={() => (here && holds ? onToggle(file.id, !open) : onPick(file))}
				>
					<FileIcon mimeType={file.mimeType} />
					<span>{file.title || t("untitled")}</span>
				</button>
			</div>
			{open && (
				<ul style={at(level + 1)}>
					{listing?.kind === "files" &&
						listing.files.map((one) => <Item key={one.id} {...shared} file={one} above={[...above, file.id]} />)}
					<Unlisted folder={file.id} listings={listings} as="li" />
				</ul>
			)}
		</li>
	);
}
