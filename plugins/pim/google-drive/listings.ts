// What Google said of folders and files, shared by the tree and the folder shown: each is asked about once, and again
// on Refresh, after a failure or with an answer to Google's question.
import { type ThingViewProps, useAction, useMessages } from "@earendil-works/pi-roam/v1/web";
import { useCallback, useMemo, useRef, useState } from "react";
import { type AccountKind, type Answer, DRIVES, type File, SHARED } from "./contract.ts";
import type { Question } from "./mcp.ts";
import { messages } from "./messages.ts";
import { byName, FOLDER } from "./services.ts";

type Held = ThingViewProps<typeof AccountKind, readonly ["info"]>["held"];
type Read = NonNullable<Held["can"]["read"]>;
export type Listing = Awaited<ReturnType<Read["browse"]>>;
export type Found = Awaited<ReturnType<Read["find"]>>;

/** Where files are that is no folder of their own, and what a person calls it. */
export const PLACES = { root: "myDrive", [SHARED]: "shared", [DRIVES]: "drives" } as const;
export type PlaceId = keyof typeof PLACES;
export const isPlace = (id: string): id is PlaceId => Object.hasOwn(PLACES, id);
export const place = (id: PlaceId, t: (key: (typeof PLACES)[PlaceId]) => string): File => ({
	id,
	title: t(PLACES[id]),
	mimeType: FOLDER,
	parentId: "",
	owner: "",
	modified: "",
	size: 0,
	shortcut: "",
});

/** A file as an address names it: by its ID alone. */
export const unnamed = (id: string, mimeType: string): File => ({
	id,
	mimeType,
	title: "",
	parentId: "",
	owner: "",
	modified: "",
	size: 0,
	shortcut: "",
});

/** The ID of what a list shows: a shortcut's own, not the one of what it leads to. */
export const entryOf = (file: File) => file.shortcut || file.id;
const same = (a: File, b: File) => entryOf(a) === entryOf(b);

export const answerTo = ({ field, key, state }: Question, choice: string): Answer => ({ field, key, state, choice });

const failed = (text: string) => ({ kind: "failed" as const, text });

/** Asks for things by ID and keeps the newest answer to each. */
function useAsked<T>(ask: (id: string, answer?: Answer) => Promise<T>) {
	const [all, setAll] = useState<Readonly<Record<string, T>>>({});
	const turns = useRef<Record<string, number>>({});
	const load = useCallback(
		(id: string, answer?: Answer) => {
			const turn = (turns.current[id] ?? 0) + 1;
			turns.current[id] = turn;
			void ask(id, answer).then((said) => {
				if (turns.current[id] === turn) setAll((before) => ({ ...before, [id]: said }));
			});
		},
		[ask],
	);
	/** Once, however many parts of the page show it. */
	const want = useCallback(
		(id: string, answer?: Answer) => {
			if (answer || !turns.current[id]) load(id, answer);
		},
		[load],
	);
	const keep = useCallback((id: string, value: T) => setAll((before) => ({ ...before, [id]: value })), []);
	/** Each answer known made anew. */
	const change = useCallback(
		(to: (now: T, id: string) => T) =>
			setAll((before) => Object.fromEntries(Object.entries(before).map(([id, now]) => [id, to(now, id)]))),
		[],
	);
	/** Forgets the rest: it is asked for again once somebody looks. */
	const refresh = useCallback(
		(shown: readonly string[]) => {
			const again = new Set(shown);
			for (const id of Object.keys(turns.current)) if (!again.has(id)) delete turns.current[id];
			setAll((before) => Object.fromEntries(Object.entries(before).filter(([id]) => again.has(id))));
			for (const id of again) load(id);
		},
		[load],
	);
	return { all, change, keep, load, refresh, want };
}

const without = (files: readonly File[], file: File) => files.filter((one) => !same(one, file));
const filesOf = (now: Listing, to: (files: readonly File[]) => File[]): Listing =>
	now.kind === "files" ? { ...now, files: to(now.files).sort(byName) } : now;

export function useListings(held: Held) {
	const { overlap } = useAction(held);
	const { t } = useMessages(messages);
	const read = held.can.read;
	const folders = useAsked<Listing>(
		useCallback(
			async (folder, answer) => {
				if (!read) return failed("");
				const said = await overlap((ctx) => read.browse({ folder, ...(answer ? { answer } : {}) }, ctx));
				return said.kind === "done" ? said.value : failed(said.error);
			},
			[read, overlap],
		),
	);
	const files = useAsked<Found>(
		useCallback(
			async (id, answer) => {
				if (!read) return failed("");
				const said = await overlap((ctx) => read.find({ id, ...(answer ? { answer } : {}) }, ctx));
				if (said.kind !== "done") return failed(said.error);
				const { value } = said;
				// Named in any case, so that nobody asks for it again.
				return value.kind === "file" ? { ...value, file: { ...value.file, title: value.file.title || id } } : value;
			},
			[read, overlap],
		),
	);

	/** Each listed file and the folder it was listed in, one's own folders before Shared with me. No shortcuts: they
	 * have another name than what they lead to, and can lead back up. */
	const { listed, rootId } = useMemo(() => {
		const listed = new Map<string, { file: File; folder: string }>();
		for (const [folder, listing] of Object.entries(folders.all))
			if (listing.kind === "files")
				for (const file of listing.files)
					if (!file.shortcut && (!listed.has(file.id) || folder !== SHARED)) listed.set(file.id, { file, folder });
		const root = folders.all.root;
		return {
			listed,
			rootId: root?.kind === "files" ? (root.files.find((file) => file.parentId)?.parentId ?? "") : "",
		};
	}, [folders.all]);

	const foundFile = (id: string) => {
		const found = files.all[id];
		return found?.kind === "file" ? found.file : undefined;
	};
	/** `file` with all that is known of it: an address carries only its ID. */
	const fileOf = (file: File): File =>
		isPlace(file.id) ? place(file.id, t) : (listed.get(file.id)?.file ?? foundFile(file.id) ?? file);
	/** The folders down to `file`, itself last, as far up as they are known. */
	const pathOf = (file: File): File[] => {
		const path = [file];
		for (let depth = 0; depth < 50; depth++) {
			const [top] = path;
			if (!top || isPlace(top.id)) break;
			const up = listed.get(top.id)?.folder ?? top.parentId;
			const id = up !== "" && up === rootId ? "root" : up;
			if (!id || path.some((one) => one.id === id)) break;
			path.unshift(fileOf({ ...top, id, title: "", mimeType: FOLDER, parentId: "" }));
		}
		return path;
	};
	const { keep } = files;
	/** What was picked keeps its name when its folder's list goes; a shortcut's only while nothing better is known. */
	const remember = (file: File) => {
		if (!file.shortcut || !(listed.has(file.id) || foundFile(file.id))) keep(file.id, { kind: "file", file });
	};
	/** A folder's ID in Google's words, and as the lists here know it: My Drive has one of its own there. */
	const idOf = (key: string) => (key === "root" && rootId ? rootId : key);
	const keyOf = (id: string) => (id !== "" && id === rootId ? "root" : id);
	/** The folder an entry is in, as far as it is known; empty for what is only shared. */
	const folderOf = (file: File): string =>
		Object.entries(folders.all).find(
			([id, now]) => id !== SHARED && now.kind === "files" && now.files.some((one) => same(one, file)),
		)?.[0] ?? keyOf(file.parentId);

	// What was done shows at once: Google's search can take a while to know of it.
	const { change } = folders;
	const add = (folder: string, file: File) =>
		change((now, id) => (id === folder ? filesOf(now, (files) => [...without(files, file), file]) : now));
	const know = (file: File, now: Partial<File>) =>
		files.change((found) =>
			!file.shortcut && found.kind === "file" && found.file.id === file.id
				? { ...found, file: { ...found.file, ...now } }
				: found,
		);
	const removed = (file: File) => change((now) => filesOf(now, (files) => without(files, file)));
	const renamed = (file: File, title: string) => {
		change((now) => filesOf(now, (files) => files.map((one) => (same(one, file) ? { ...one, title } : one))));
		know(file, { title });
	};
	const moved = (file: File, to: string) => {
		const next = { ...file, parentId: idOf(to) };
		change((now, id) =>
			// It stays shared, wherever it is.
			id === SHARED ? now : filesOf(now, (files) => [...without(files, file), ...(id === to ? [next] : [])]),
		);
		know(file, { parentId: next.parentId });
	};
	return {
		add,
		folderOf,
		idOf,
		keyOf,
		moved,
		removed,
		renamed,
		folders: folders.all,
		found: files.all,
		fileOf,
		pathOf,
		remember,
		list: folders.want,
		again: folders.load,
		refresh: folders.refresh,
		find: files.want,
	};
}
export type Listings = ReturnType<typeof useListings>;
