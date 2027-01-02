import { CallIcon } from "@earendil-works/elanor-icons-react/call";
import { MusicNoteIcon } from "@earendil-works/elanor-icons-react/music-note";
import { RssFeedIcon } from "@earendil-works/elanor-icons-react/rss-feed";
import { VideocamIcon } from "@earendil-works/elanor-icons-react/videocam";
import { Button, Search } from "@earendil-works/elanor-react";
import {
	AppsIcon,
	ChatBubbleIcon,
	ChevronLeftIcon,
	ChevronRightIcon,
	DescriptionIcon,
	EditSquareIcon,
	FolderIcon,
	HomeIcon,
	ImageIcon,
	PersonIcon,
} from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import s from "./android.module.css";
export const icons = {
	Home: HomeIcon,
	Files: FolderIcon,
	Audio: MusicNoteIcon,
	Photos: ImageIcon,
	Videos: VideocamIcon,
	Messages: ChatBubbleIcon,
	Documents: DescriptionIcon,
	Apps: AppsIcon,
	Notes: EditSquareIcon,
	"Feed entries": RssFeedIcon,
	Calls: CallIcon,
	Contacts: PersonIcon,
};

export function Find({
	label,
	query,
	search,
	max,
}: {
	label: string;
	query: string;
	search: (q: string) => void;
	max: number;
}) {
	const [input, type] = useState(query);
	return (
		<form
			className={s.find}
			onSubmit={(e) => {
				e.preventDefault();
				search(input.trim());
			}}
		>
			<Search
				aria-label={label}
				placeholder={label}
				value={input}
				maxLength={max}
				onValueChange={(v) => {
					type(v);
					if (!v && query) search("");
				}}
			/>
			<Button type="submit" hierarchy="secondary">
				Search
			</Button>
		</form>
	);
}
export function Time({ value }: { value: string }) {
	const when = new Date(/^\d+$/.test(value) ? Number(value) : value);
	if (Number.isNaN(when.valueOf())) return null;
	return (
		<time title={when.toLocaleString()}>
			{when.toLocaleString(undefined, {
				month: "short",
				day: "numeric",
				year: when.getFullYear() !== new Date().getFullYear() ? "numeric" : undefined,
				hour: "numeric",
				minute: "2-digit",
			})}
		</time>
	);
}
export function Pager({
	offset,
	size,
	more,
	go,
}: {
	offset: number;
	size: number;
	more: boolean;
	go: (n: number) => void;
}) {
	if (!more && !offset) return null;
	return (
		<nav className={s.pager} aria-label="Pages">
			<Button hierarchy="tertiary" disabled={!offset} onClick={() => go(Math.max(0, offset - size))}>
				<ChevronLeftIcon />
				Previous
			</Button>
			<span>Page {1 + offset / size}</span>
			<Button hierarchy="tertiary" disabled={!more} onClick={() => go(offset + size)}>
				Next
				<ChevronRightIcon />
			</Button>
		</nav>
	);
}
