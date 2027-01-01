// What can be done with files, as in Google Drive: from a menu on each, from a selection, and by dragging onto a folder.

import { Button } from "@earendil-works/elanor-react";
import {
	ConfirmSheet,
	DeleteIcon,
	DownloadIcon,
	EditIcon,
	FolderOpenIcon,
	LinkIcon,
	Menu,
	OpenInNewIcon,
	SheetFrame,
	type ThingViewProps,
	useAction,
	useMessages,
	usePopup,
	useSheet,
	ViewColumn2Icon,
} from "@earendil-works/pi-roam/v1/web";
import {
	createContext,
	type DragEvent,
	type HTMLAttributes,
	type MouseEvent,
	type ReactNode,
	useContext,
	useEffect,
	useRef,
	useState,
} from "react";
import type { AccountKind, Answer, File } from "./contract.ts";
import type { useOpenFile } from "./file-pane.tsx";
import css from "./google.module.css";
import { CopyIcon } from "./icons.tsx";
import { entryOf, isPlace, type Listings, place } from "./listings.ts";
import { messages } from "./messages.ts";
import { NameDialog } from "./new.tsx";
import { DRIVES, downloadOf, FOLDER, linkTo, SHARED } from "./services.ts";
import { Tree } from "./tree.tsx";
import type { Said, Work } from "./work.tsx";

type Held = ThingViewProps<typeof AccountKind, readonly ["info"]>["held"];
type How = Parameters<NonNullable<Held["can"]["write"]>["alter"]>[0]["how"];
type Anchor = Element | { readonly getBoundingClientRect: () => DOMRect };
type Props = HTMLAttributes<HTMLElement>;

/** What rows, entries and folders spread on their elements to take part. */
type Acts = {
	readonly write: boolean;
	readonly pick: (event: MouseEvent, file: File, show: (file: File) => void) => void;
	/** The menu of these files at `anchor`. */
	readonly menu: (files: readonly File[], anchor: Anchor) => void;
	/** For one file's element: a right press opens its menu, and it can be dragged. `files`: with those selected. */
	readonly fileProps: (file: File, files?: readonly File[]) => Props & { readonly draggable?: boolean };
	/** For a folder's element: files dropped there move into it. */
	readonly folderProps: (folder: File) => Props;
	readonly move: (files: readonly File[]) => void;
	readonly rename: (file: File) => void;
	readonly trash: (files: readonly File[]) => void;
};
const NONE: Acts = {
	write: false,
	pick: (_event, file, show) => show(file),
	menu: () => {},
	fileProps: () => ({}),
	folderProps: () => ({}),
	move: () => {},
	rename: () => {},
	trash: () => {},
};
/** None where files are only chosen, as in the dialog that asks where to. */
const ActsContext = createContext<Acts>(NONE);
export const useActs = () => useContext(ActsContext);

/** Neither a place nor a shared drive is a file that could be renamed or moved. */
const isFixed = (file: File) => isPlace(file.id) || file.parentId === DRIVES;

export function FileActs({
	allow,
	children,
	current,
	email,
	held,
	listings,
	onGone,
	path,
	separate,
	work,
}: {
	/** What a person can do when Google refuses, shown under its words. */
	readonly allow: (close: () => void) => ReactNode;
	readonly children: ReactNode;
	/** The folder shown, or the one of the file shown. */
	readonly current: File;
	readonly email: string;
	readonly held: Held;
	readonly listings: Listings;
	/** The files went to the trash: `path` may lead through one. */
	readonly onGone: (file: File) => void;
	readonly path: readonly File[];
	readonly separate: ReturnType<typeof useOpenFile>;
	readonly work: Work;
}) {
	const { t } = useMessages(messages);
	const { overlap } = useAction(held);
	const write = held.can.write;
	const popup = usePopup();
	const sheet = useSheet();
	/** What the menu or the dialog is about. */
	const [about, setAbout] = useState<{ readonly files: readonly File[]; readonly anchor?: Anchor }>({ files: [] });
	const dragged = useRef<readonly File[]>([]);
	const { files } = about;
	const [only] = files.length === 1 ? files : [];

	const alter = async (file: File, how: How, answer?: Answer): Promise<Said> => {
		const said = await overlap((ctx) => write!.alter({ id: entryOf(file), how, ...(answer ? { answer } : {}) }, ctx));
		return said.kind === "done" ? said.value : { kind: "failed", text: said.error };
	};

	/** Whether all of them can go into `folder`: it is another one than theirs, and not inside one of them. */
	const fits = (some: readonly File[], folder: File) => {
		if (folder.id === SHARED || folder.id === DRIVES || folder.mimeType !== FOLDER) return false;
		const above = new Set(listings.pathOf(folder).map(({ id }) => id));
		return some.length > 0 && some.every((one) => !above.has(one.id) && listings.folderOf(one) !== folder.id);
	};
	const moveAll = (moves: readonly { readonly file: File; readonly to: string }[], where: string, undo: boolean) => {
		// Back to where each was, for those whose folder is known.
		const back = moves.flatMap(({ file }) => {
			const from = listings.folderOf(file);
			return from ? [{ file, to: from }] : [];
		});
		const moved = new Set<string>();
		work.run(
			moves.map(({ file, to }) => ({
				name: file.title,
				run: async (answer) => {
					const said = await alter(file, { kind: "move", folder: listings.idOf(to) }, answer);
					if (said.kind === "done") {
						listings.moved(file, to);
						moved.add(entryOf(file));
					}
					return said;
				},
			})),
			{
				doing: (name, at, of) => t("moving", name, at, of),
				failed: (name, why) => t("notMoved", name, why),
				done: (count) => ({
					text: t("moved", count, moves[0]?.file.title ?? "", where),
					next: undo && back.length === moves.length && (
						<Button
							hierarchy="tertiary"
							density="compact"
							onClick={() =>
								moveAll(
									back.filter(({ file }) => moved.has(entryOf(file))),
									t("before"),
									false,
								)
							}
						>
							{t("undo")}
						</Button>
					),
				}),
			},
		);
	};
	const moveTo = (some: readonly File[], folder: File) =>
		moveAll(
			some.map((file) => ({ file, to: folder.id })),
			folder.title,
			true,
		);
	/** Over the Drive API: Google asks nothing, and what went to the trash comes back from it. */
	const direct = held.data.info.view !== "off";
	const restoreAll = (some: readonly { readonly file: File; readonly from: string }[]) =>
		work.run(
			some.map(({ file, from }) => ({
				name: file.title,
				run: async (answer) => {
					const said = await alter(file, { kind: "restore" }, answer);
					if (said.kind === "done" && from) listings.add(from, file);
					return said;
				},
			})),
			{
				doing: (name, at, of) => t("restoring", name, at, of),
				failed: (name, why) => t("notRestored", name, why),
				done: (count) => ({ text: t("restored", count, some[0]?.file.title ?? "") }),
			},
		);
	const trashAll = (some: readonly File[]) => {
		const gone: { readonly file: File; readonly from: string }[] = [];
		work.run(
			some.map((file) => ({
				name: file.title,
				run: async (answer) => {
					const from = listings.folderOf(file);
					const said = await alter(file, { kind: "trash" }, answer);
					if (said.kind === "done") {
						gone.push({ file, from });
						listings.removed(file);
						onGone(file);
					}
					return said;
				},
			})),
			{
				doing: (name, at, of) => t("trashing", name, at, of),
				failed: (name, why) => t("notTrashed", name, why),
				done: (count) => ({
					text: t("trashed", count, gone[0]?.file.title ?? ""),
					next: direct ? (
						<Button hierarchy="tertiary" density="compact" onClick={() => restoreAll(gone)}>
							{t("undo")}
						</Button>
					) : (
						<a href="https://drive.google.com/drive/trash" target="_blank" rel="noopener noreferrer">
							{t("openTrash")}
						</a>
					),
				}),
			},
		);
	};
	const copyAll = (some: readonly File[]) =>
		work.run(
			some.map((file) => ({
				name: file.title,
				run: async (answer) => {
					const said = await overlap((ctx) => write!.copy({ id: file.id, ...(answer ? { answer } : {}) }, ctx));
					if (said.kind !== "done") return { kind: "failed", text: said.error };
					if (said.value.kind !== "file") return said.value;
					listings.add(listings.keyOf(said.value.file.parentId) || current.id, said.value.file);
					return { kind: "done" };
				},
			})),
			{
				doing: (name, at, of) => t("copying", name, at, of),
				failed: (name, why) => t("notCopied", name, why),
				done: (count) => ({ text: t("copied", count, some[0]?.title ?? "") }),
			},
		);
	const copyLinks = async (some: readonly File[]) => {
		try {
			await navigator.clipboard.writeText(some.map((file) => linkTo(file)).join("\n"));
			work.say(t("linkCopied", some.length));
		} catch {
			work.say(t("linkNotCopied"));
		}
	};
	const ask = (id: "rename" | "move" | "trash", some: readonly File[]) => {
		if (!write || some.length === 0 || some.some(isFixed)) return;
		// As in Google Drive: done at once, and undone as easily.
		if (id === "trash" && direct) return trashAll(some);
		setAbout({ files: some });
		sheet.open(id);
	};
	// The first click would replace the whole list before a double click reaches its link.
	// Folders, touch and keyboard navigation don't have to wait.
	const pending = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
	const cancelPick = () => clearTimeout(pending.current);
	useEffect(() => () => clearTimeout(pending.current), []);
	const menu: Acts["menu"] = (some, anchor) => {
		cancelPick();
		setAbout({ files: some, anchor });
		popup.onOpenChange(true);
	};
	const acts: Acts = {
		write: write !== undefined,
		pick: (event, file, show) => {
			cancelPick();
			if (file.mimeType === FOLDER || !event.detail || (event.nativeEvent as PointerEvent).pointerType === "touch")
				show(file);
			else if (event.detail === 1) pending.current = setTimeout(() => show(file), 300);
		},
		menu,
		move: (some) => ask("move", some),
		rename: (file) => ask("rename", [file]),
		trash: (some) => ask("trash", some),
		fileProps: (file, some = [file]) => {
			if (isPlace(file.id)) return { onPointerDown: cancelPick };
			return {
				onPointerDown: cancelPick,
				onDoubleClick: (event) => {
					if (file.mimeType === FOLDER || event.ctrlKey || event.metaKey || event.shiftKey || event.button !== 0)
						return;
					event.preventDefault();
					cancelPick();
					separate.open(file);
				},
				onKeyDown: (event) => {
					if (file.mimeType === FOLDER || event.key !== "Enter" || !(event.ctrlKey || event.metaKey)) return;
					event.preventDefault();
					cancelPick();
					if (!event.repeat) separate.open(file);
				},
				onContextMenu: (event: MouseEvent<HTMLElement>) => {
					event.preventDefault();
					const { clientX: x, clientY: y, currentTarget } = event;
					// The keyboard's menu key names no place.
					menu(some, x || y ? { getBoundingClientRect: () => new DOMRect(x, y, 0, 0) } : currentTarget);
				},
				...(write && !isFixed(file)
					? {
							draggable: true,
							onDragStart: ({ dataTransfer }: DragEvent) => {
								dragged.current = some;
								dataTransfer.effectAllowed = "copyMove";
								const links = some.map((one) => linkTo(one)).join("\n");
								dataTransfer.setData("text/uri-list", links);
								dataTransfer.setData("text/plain", links);
							},
							onDragEnd: () => {
								dragged.current = [];
							},
						}
					: {}),
			};
		},
		folderProps: (folder) => {
			if (!write || folder.mimeType !== FOLDER) return {};
			const over = (event: DragEvent<HTMLElement>, on: boolean) => {
				if (on) event.currentTarget.dataset.over = "";
				else delete event.currentTarget.dataset.over;
			};
			return {
				onDragOver: (event) => {
					if (!fits(dragged.current, folder)) return;
					event.preventDefault();
					event.dataTransfer.dropEffect = "move";
					over(event, true);
				},
				onDragLeave: (event) => over(event, false),
				onDrop: (event) => {
					over(event, false);
					const some = dragged.current;
					dragged.current = [];
					if (!fits(some, folder)) return;
					event.preventDefault();
					moveTo(some, folder);
				},
			};
		},
	};
	const fixed = files.some(isFixed);
	const copies = files.filter(({ mimeType }) => mimeType !== FOLDER);
	const download = only ? downloadOf(only, email) : "";
	return (
		<ActsContext.Provider value={acts}>
			{children}
			<Menu.Root popup={popup}>
				<Menu.Portal>
					<Menu.Positioner anchor={about.anchor ?? null} align="start" sideOffset={2}>
						<Menu.Popup className={css.menu} aria-label={t("actions")}>
							{only && only.mimeType !== FOLDER && separate.inSession && (
								<Menu.Item icon={<ViewColumn2Icon />} onClick={() => separate.open(only)}>
									{t("openPane")}
								</Menu.Item>
							)}
							{only && (
								<Menu.LinkItem
									icon={<OpenInNewIcon />}
									href={linkTo(only, email)}
									target="_blank"
									rel="noopener noreferrer"
									closeOnClick
								>
									{t("openTab")}
								</Menu.LinkItem>
							)}
							{download && (
								<Menu.LinkItem
									icon={<DownloadIcon />}
									href={download}
									target="_blank"
									rel="noopener noreferrer"
									closeOnClick
								>
									{t("download")}
								</Menu.LinkItem>
							)}
							<Menu.Item icon={<LinkIcon />} onClick={() => void copyLinks(files)}>
								{t("copyLink")}
							</Menu.Item>
							{write && !fixed && (
								<>
									<Menu.Separator />
									{only && (
										<Menu.Item icon={<EditIcon />} onClick={() => acts.rename(only)}>
											{t("rename")}
										</Menu.Item>
									)}
									{copies.length === files.length && (
										<Menu.Item icon={<CopyIcon />} onClick={() => copyAll(copies)}>
											{t("copy")}
										</Menu.Item>
									)}
									<Menu.Item icon={<FolderOpenIcon />} onClick={() => acts.move(files)}>
										{t("move")}
									</Menu.Item>
									<Menu.Separator />
									<Menu.Item icon={<DeleteIcon />} onClick={() => acts.trash(files)}>
										{t("trash")}
									</Menu.Item>
								</>
							)}
						</Menu.Popup>
					</Menu.Positioner>
				</Menu.Portal>
			</Menu.Root>
			{only && sheet.isOpen("rename") && (
				<NameDialog
					heading={t("renameTitle")}
					act={t("rename")}
					acting={t("renaming")}
					initial={only.title}
					allow={() => allow(sheet.close)}
					onClose={sheet.close}
					onName={async (title, answer) => {
						const said = await alter(only, { kind: "rename", title }, answer);
						if (said.kind === "done") {
							listings.renamed(only, title);
							sheet.close();
						}
						return said;
					}}
				/>
			)}
			{sheet.isOpen("move") && (
				<MoveDialog
					fits={(folder) => fits(files, folder)}
					listings={listings}
					start={path}
					title={t("moveTitle", files.length, files[0]?.title ?? "")}
					onClose={sheet.close}
					onMove={(folder) => {
						sheet.close();
						moveTo(files, folder);
					}}
				/>
			)}
			{sheet.isOpen("trash") && (
				<ConfirmSheet
					title={t("trashTitle", files.length, files[0]?.title ?? "")}
					text={t(files.some(({ mimeType }) => mimeType === FOLDER) ? "trashFolderText" : "trashText")}
					act={t("trash")}
					onClose={sheet.close}
					onConfirm={async () => trashAll(files)}
				/>
			)}
		</ActsContext.Provider>
	);
}

/** Asks where to: the folders alone, from where the files are. */
function MoveDialog({
	fits,
	listings,
	onClose,
	onMove,
	start,
	title,
}: {
	readonly fits: (folder: File) => boolean;
	readonly listings: Listings;
	readonly onClose: () => void;
	readonly onMove: (folder: File) => void;
	readonly start: readonly File[];
	readonly title: string;
}) {
	const { t } = useMessages(messages);
	const [open, setOpen] = useState<ReadonlySet<string>>(new Set(["root", ...start.map(({ id }) => id)]));
	const [to, setTo] = useState<File>(start.findLast(({ mimeType }) => mimeType === FOLDER) ?? place("root", t));
	const toggle = (id: string, on: boolean) => {
		const next = new Set(open);
		if (on) next.add(id);
		else next.delete(id);
		setOpen(next);
	};
	return (
		<SheetFrame title={title} onClose={onClose}>
			<div className={css.new}>
				<nav className={css.folders} aria-label={t("moveWhere")}>
					<Tree folders listings={listings} open={open} selected={to.id} onPick={setTo} onToggle={toggle} />
				</nav>
				<div className={css.buttons}>
					<Button hierarchy="secondary" onClick={onClose}>
						{t("cancel")}
					</Button>
					<Button disabled={!fits(to)} onClick={() => onMove(to)}>
						{t("moveHere")}
					</Button>
				</div>
			</div>
		</SheetFrame>
	);
}
