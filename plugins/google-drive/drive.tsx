// Google Drive beside the chat: the tree, a folder's files, a file in Google's own editor, and its name for the message.

import { Button, IconButton } from "@earendil-works/elanor-react";
import {
	ChevronLeftIcon,
	ErrorLine,
	MoreHorizIcon,
	OpenInNewIcon,
	RefreshIcon,
	type RouteShape,
	SettingsIcon,
	type ThingViewProps,
	useMessages,
	useSheet,
	ViewAgendaIcon,
	ViewColumn2Icon,
} from "@earendil-works/pi-roam/v1/web";
import { type FormEvent, useCallback, useLayoutEffect, useRef, useState } from "react";
import { FileActs, useActs } from "./acts.tsx";
import { AccountSettings } from "./connect.tsx";
import type { AccountKind, File } from "./contract.ts";
import { canBrowse, useOpenFile } from "./file-pane.tsx";
import { FolderView } from "./folder.tsx";
import css from "./google.module.css";
import { isPlace, place, unnamed, useListings } from "./listings.ts";
import { messages } from "./messages.ts";
import { NewFile, NewMenu, useUploads } from "./new.tsx";
import { type Access, FOLDER, linkTo, type NewType, readLink, readPlace } from "./services.ts";
import { useTabIcon } from "./tab-icon.ts";
import { Tree } from "./tree.tsx";
import { useMention, useWholePlace, Viewer } from "./viewer.tsx";
import { AllowMore, useWork } from "./work.tsx";

type Props = ThingViewProps<typeof AccountKind, readonly ["info"], File | undefined>;

const NATIVE = "application/vnd.google-apps.";
/** The address carries the file: its type where the address needs it, and its ID. */
export const DriveRoute: RouteShape<File | undefined> = {
	parse: ([type, id, ...inner]) => {
		if (type === undefined) return { value: undefined, inner: [] };
		if (!/^[a-z]+$/.test(type) || !id || !(isPlace(id) || readLink(id))) return undefined;
		return { value: unnamed(id, type === "file" ? "" : NATIVE + type), inner };
	},
	format: (file) =>
		file ? [file.mimeType.startsWith(NATIVE) ? file.mimeType.slice(NATIVE.length) : "file", file.id] : [],
};

export function Drive({ held, route, thing, workspace }: Props) {
	const { access, status, view } = held.data.info;
	const { t } = useMessages(messages);
	// With no separate grant for the view, use what agents have.
	const noDrive = view === "off" && status === "connected" && !access.includes("drive");
	if (!canBrowse(held.data.info))
		return (
			<div className={css.start}>
				{noDrive && <p>{t("noDrive")}</p>}
				<AccountSettings
					held={held}
					readOnly={false}
					thing={thing}
					{...(noDrive ? { wanted: "drive" as const } : {})}
				/>
			</div>
		);
	return <Browser held={held} route={route} thing={thing} workspace={workspace} />;
}

/** The one sheet of this view. */
const NEW = "new";

function Browser({ held, route, thing, workspace }: Props) {
	const { email } = held.data.info;
	const { t } = useMessages(messages);
	const listings = useListings(held);
	const whole = useWholePlace();
	const separate = useOpenFile(workspace, thing, email);
	const [tree, showTree] = useState(true);
	/** The folders open in the tree. */
	const [open, setOpen] = useState<ReadonlySet<string>>(new Set(["root"]));
	const [settings, showSettings] = useState(false);
	/** What the settings offer to add, after Google refused for want of it. */
	const [wanted, want] = useState<Access>();
	const sheet = useSheet();
	const [making, setMaking] = useState<NewType>("document");
	const picker = useRef<HTMLInputElement>(null);
	/** What is being typed over the address of the file with this ID; gone once another one is open. */
	const [typed, setTyped] = useState<{ readonly over: string; readonly text: string }>();
	const [problem, setProblem] = useState("");

	const file = listings.fileOf(route.value ?? place("root", t));
	const isFolder = file.mimeType === FOLDER;
	const path = listings.pathOf(file);
	/** Where a new file goes: the folder shown, or the open file's; My Drive for what is no folder of its own. */
	const folder = isFolder ? file : path.at(-2);
	const target = folder && !isPlace(folder.id) ? folder : place("root", t);
	const parentId = isPlace(target.id) ? "" : target.id;
	/** Google lets Pi change only its own files, unless a person allowed it all of them. */
	const allow = (close: () => void) =>
		held.data.info.view === "off" &&
		!held.data.info.access.includes("organize") && (
			<AllowMore
				onAllow={
					held.can.manage &&
					(() => {
						close();
						want("organize");
						showSettings(true);
					})
				}
			/>
		);
	const work = useWork(allow);
	const upload = useUploads({ held, work }, (into, sent) => listings.add(into || "root", sent));
	useTabIcon(thing);
	/** Where one is by the time something is done. */
	const now = useRef(path);
	useLayoutEffect(() => {
		now.current = path;
	});

	const toggle = useCallback(
		(id: string, on: boolean) =>
			setOpen((before) => {
				const next = new Set(before);
				if (on) next.add(id);
				else next.delete(id);
				return next;
			}),
		[],
	);
	const show = (next: File) => {
		listings.remember(next);
		// The tree follows into a folder opened from its list.
		if (next.mimeType === FOLDER) setOpen((before) => new Set([...before, next.id, ...(isFolder ? [file.id] : [])]));
		route.go(next);
		showSettings(false);
		setTyped(undefined);
		setProblem("");
	};
	const plainUrl = linkTo(file);
	const address = typed?.over === file.id ? typed.text : plainUrl;
	const refresh = () => listings.refresh([...open, ...(isFolder ? [file.id] : [])]);
	const openInput = (event: FormEvent) => {
		event.preventDefault();
		const at = readPlace(address);
		const link = at ? { id: at, mimeType: FOLDER } : readLink(address);
		setProblem(link ? "" : t("notALink"));
		if (!link) return;
		setTyped(undefined);
		showSettings(false);
		if (link.id !== file.id) route.go(unnamed(link.id, link.mimeType));
	};

	useMention(file);
	const actions = (
		<>
			{held.can.write && (
				<NewMenu
					where={target.title}
					uploading={work.busy}
					onMake={(type) => {
						setMaking(type);
						sheet.open(NEW);
					}}
					onUpload={() => picker.current?.click()}
				/>
			)}
			<IconButton aria-label={t("refresh")} title={t("refresh")} onClick={refresh}>
				<RefreshIcon />
			</IconButton>
		</>
	);
	return (
		<section className={css.shell} data-tree={tree} ref={whole}>
			<FileActs
				separate={separate}
				allow={allow}
				current={folder ?? target}
				email={email}
				held={held}
				listings={listings}
				path={path}
				work={work}
				onGone={(gone) => {
					// Out of what went to the trash, into the folder it was in.
					const at = gone.shortcut ? -1 : now.current.findIndex(({ id }) => id === gone.id);
					if (at >= 0) show(now.current[at - 1] ?? place("root", t));
				}}
			>
				<header className={css.bar}>
					<IconButton
						density="compact"
						className={css.toggle}
						aria-label={t(tree ? "hideTree" : "showTree")}
						title={t(tree ? "hideTree" : "showTree")}
						aria-pressed={tree}
						onClick={() => showTree(!tree)}
					>
						<ViewAgendaIcon />
					</IconButton>
					{!isFolder && (
						<IconButton
							density="compact"
							className={css.back}
							aria-label={t("explorer")}
							title={t("explorer")}
							onClick={() => show(folder ?? place("root", t))}
						>
							<ChevronLeftIcon />
						</IconButton>
					)}
					<span className={css.account} title={email}>
						{email}
					</span>
					<form onSubmit={openInput}>
						<input
							aria-label={t("paste")}
							placeholder={t("paste")}
							spellCheck={false}
							value={address}
							onChange={({ target }) => setTyped({ over: file.id, text: target.value })}
							onKeyDown={({ key }) => {
								if (key !== "Escape") return;
								setTyped(undefined);
								setProblem("");
							}}
							// As a browser's address bar: the first press selects all of it, to copy or to paste over.
							onMouseDown={(event) => {
								if (document.activeElement === event.currentTarget) return;
								event.preventDefault();
								event.currentTarget.select();
							}}
						/>
						{address.trim() !== "" && address !== plainUrl && (
							<Button type="submit" density="compact">
								{t("go")}
							</Button>
						)}
					</form>
					{separate.inSession && !isFolder && file.mimeType && (
						<IconButton
							density="compact"
							aria-label={t("openPane")}
							title={t("openPane")}
							onClick={() => separate.open(file)}
						>
							<ViewColumn2Icon />
						</IconButton>
					)}
					<a
						href={linkTo(file, email)}
						target="_blank"
						rel="noopener noreferrer"
						aria-label={t("openTab")}
						title={t("openTab")}
					>
						<OpenInNewIcon />
					</a>
					<Actions file={file} />
					<IconButton
						density="compact"
						aria-label={t("account")}
						title={t("account")}
						aria-pressed={settings}
						onClick={() => {
							want(undefined);
							showSettings(!settings);
						}}
					>
						<SettingsIcon />
					</IconButton>
				</header>
				<ErrorLine {...(problem ? { text: problem } : {})} />
				<input
					ref={picker}
					type="file"
					multiple
					hidden
					aria-label={t("upload")}
					onChange={({ target: { files }, currentTarget }) => {
						const picked = [...(files ?? [])];
						currentTarget.value = "";
						if (picked.length === 0) return;
						// Where they arrive.
						if (file.id !== target.id) show(target);
						upload(picked, parentId);
					}}
				/>
				{sheet.isOpen(NEW) && (
					<NewFile
						allow={() => allow(sheet.close)}
						folder={parentId}
						held={held}
						path={listings.pathOf(target).flatMap(({ title }) => title || [])}
						type={making}
						onClose={sheet.close}
						onMade={(made) => {
							listings.add(target.id, made);
							show(made);
						}}
					/>
				)}
				<div className={css.panes}>
					<nav className={css.tree} aria-label={t("drive")}>
						<div className={css.actions}>{actions}</div>
						<Tree listings={listings} open={open} selected={file.id} onPick={show} onToggle={toggle} />
					</nav>
					{work.card}
					<div className={css.viewer}>
						{settings && (
							<AccountSettings
								key={wanted}
								held={held}
								readOnly={false}
								thing={thing}
								{...(wanted ? { wanted } : {})}
							/>
						)}
						{/* Kept under the settings: what is being written in the frame stays. */}
						<div className={css.file} hidden={settings}>
							{isFolder ? (
								<FolderView
									key={file.id}
									actions={actions}
									email={email}
									folder={file}
									listings={listings}
									path={path}
									onPick={show}
								/>
							) : (
								<Viewer key={file.id} email={email} file={file} listings={listings} />
							)}
						</div>
					</div>
				</div>
			</FileActs>
		</section>
	);
}

/** The menu of what is open. */
function Actions({ file }: { readonly file: File }) {
	const { t } = useMessages(messages);
	const acts = useActs();
	if (isPlace(file.id) || !file.title) return null;
	return (
		<IconButton
			density="compact"
			aria-label={t("actionsFor", file.title)}
			title={t("actions")}
			onClick={({ currentTarget }) => acts.menu([file], currentTarget)}
		>
			<MoreHorizIcon />
		</IconButton>
	);
}
