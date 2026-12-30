// Google Drive beside the chat: the tree, a folder's files, a file in Google's own editor, and its name for the message.

import { Button, IconButton } from "@earendil-works/elanor-react";
import { PI_WORKSPACE, type ThingId } from "@earendil-works/pi-roam/v1";
import {
	AddIcon,
	ChevronLeftIcon,
	ErrorLine,
	MoreHorizIcon,
	OpenInNewIcon,
	plugin,
	RefreshIcon,
	type RouteShape,
	SettingsIcon,
	type ThingViewProps,
	useLinks,
	useMessages,
	usePageSlot,
	useSheet,
	useWorkspace,
	ViewAgendaIcon,
} from "@earendil-works/pi-roam/v1/web";
import type { ComposerButtonProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { type FormEvent, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { FileActs, useActs } from "./acts.tsx";
import { AccountSettings, Ask, Connect } from "./connect.tsx";
import type { AccountKind, File } from "./contract.ts";
import { FolderView } from "./folder.tsx";
import css from "./google.module.css";
import { answerTo, isPlace, type Listings, place, useListings } from "./listings.ts";
import { messages } from "./messages.ts";
import { NewFile, NewMenu, useUploads } from "./new.tsx";
import { type Access, FOLDER, linkTo, type NewType, readLink, readPlace } from "./services.ts";
import { useTabIcon } from "./tab-icon.ts";
import { Tree } from "./tree.tsx";
import { AllowMore, useWork } from "./work.tsx";

type Props = ThingViewProps<typeof AccountKind, readonly ["info"], File | undefined>;

/** The file open in the view, for the composer beside it. */
const Open = plugin("catherder.google-drive").pageSlot<{ title: string; url: string } | null>("open", { initial: null });

const NATIVE = "application/vnd.google-apps.";
/** A file as an address names it: by its ID alone. */
const unnamed = (id: string, mimeType: string): File => ({
	id,
	mimeType,
	title: "",
	parentId: "",
	owner: "",
	modified: "",
	size: 0,
	shortcut: "",
});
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

export function Drive({ held, route, thing }: Props) {
	const { access, client, ready, status, view } = held.data.info;
	const { t } = useMessages(messages);
	if (!ready && view === "off")
		return (
			<div className={css.start}>
				<p>{t("notReady")}</p>
				<OpenSetup client={client} />
			</div>
		);
	// Until the view has a client of its own, it makes do with what agents have.
	if (view === "off" ? status !== "connected" || !access.includes("drive") : view !== "connected")
		return (
			<div className={css.start}>
				{view === "off" && status === "connected" && <p>{t("noDrive")}</p>}
				<Connect held={held} thing={thing} />
			</div>
		);
	return <Browser held={held} route={route} thing={thing} />;
}

/** The way to the Pi's client, for whoever can open Pi itself. */
function OpenSetup({ client }: { readonly client: ThingId }) {
	const { t } = useMessages(messages);
	const links = useLinks();
	const hold = useWorkspace(PI_WORKSPACE, ["info"]);
	const info = hold.kind === "ready" ? hold.held.data.info : undefined;
	if (!info?.present) return null;
	return (
		<Button
			onClick={() => links.open({ kind: "thing", workspace: info.workspace, thing: client }, { kind: "settings" })}
		>
			{t("openSetup")}
		</Button>
	);
}

/** Lets the view reach over the padding around it: Pi's page and a pane each have their own. */
function useWholePlace() {
	const view = useRef<HTMLElement>(null);
	useLayoutEffect(() => {
		const root = view.current;
		let around = root?.parentElement;
		while (around && getComputedStyle(around).display === "contents") around = around.parentElement;
		if (!root || !around) return;
		const reach = (padded: Element) => {
			const { paddingTop, paddingRight, paddingBottom, paddingLeft } = getComputedStyle(padded);
			root.style.margin = [paddingTop, paddingRight, paddingBottom, paddingLeft].map((one) => `-${one}`).join(" ");
		};
		reach(around);
		// The page's padding shrinks in a low window.
		const watch = new ResizeObserver(([entry]) => entry && reach(entry.target));
		watch.observe(around);
		return () => watch.disconnect();
	}, []);
	return view;
}

/** The one sheet of this view. */
const NEW = "new";

function Browser({ held, route, thing }: Pick<Props, "held" | "route" | "thing">) {
	const { email } = held.data.info;
	const { t } = useMessages(messages);
	const listings = useListings(held);
	const whole = useWholePlace();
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

	const [, setMentioned] = usePageSlot(Open);
	const mentioned = file.title && !isPlace(file.id) ? file.title : "";
	useEffect(() => {
		setMentioned(mentioned ? { title: mentioned, url: plainUrl } : null);
		return () => setMentioned(null);
	}, [mentioned, plainUrl, setMentioned]);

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

/** The file in Google's own page. The frame is signed in as whoever the browser is signed in as at Google. */
function Viewer({
	email,
	file,
	listings,
}: {
	readonly email: string;
	readonly file: File;
	readonly listings: Listings;
}) {
	const { t } = useMessages(messages);
	const { find, found } = listings;
	const named = file.title !== "";
	// A pasted address or a reload names the file by its ID alone.
	useEffect(() => {
		if (!named) find(file.id);
	}, [named, find, file.id]);
	const about = found[file.id];
	if (file.mimeType)
		return (
			<iframe
				src={linkTo(file, email, true)}
				title={file.title || t("drive")}
				allow="clipboard-read; clipboard-write; fullscreen"
			/>
		);
	if (about?.kind === "ask")
		return <Ask question={about.question} onAnswer={(choice) => find(file.id, answerTo(about.question, choice))} />;
	return about?.kind === "failed" ? <ErrorLine text={about.text} /> : <p className={css.note}>{t("loading")}</p>;
}

/** Under the message box while a file is open: puts its name and address into the message, for the agent. */
export function OpenFile({ insert }: ComposerButtonProps) {
	const [open] = usePageSlot(Open);
	const { t } = useMessages(messages);
	if (!open) return null;
	return (
		<Button
			hierarchy="tertiary"
			density="compact"
			iconStart={<AddIcon />}
			className={css.mention}
			title={t("mention", open.title)}
			onClick={() => insert(`[${open.title.replace(/[[\]]/g, "")}](${open.url}) `)}
		>
			{open.title}
		</Button>
	);
}
