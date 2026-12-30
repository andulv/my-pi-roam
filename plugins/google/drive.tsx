// Google Drive beside the chat: the tree, a folder's files, a file in Google's own editor, and its name for the message.

import { Button, IconButton } from "@earendil-works/elanor-react";
import { PI_WORKSPACE, type ThingId } from "@earendil-works/pi-roam/v1";
import {
	AddIcon,
	ChevronLeftIcon,
	ErrorLine,
	OpenInNewIcon,
	plugin,
	RefreshIcon,
	type RouteShape,
	SettingsIcon,
	type ThingViewProps,
	useAction,
	useLinks,
	useMessages,
	usePageSlot,
	useWorkspace,
	ViewAgendaIcon,
} from "@earendil-works/pi-roam/v1/web";
import type { ComposerButtonProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { type FormEvent, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { AccountSettings, Ask, Connect } from "./connect.tsx";
import type { AccountKind, Answer, File } from "./contract.ts";
import { FolderView } from "./folder.tsx";
import css from "./google.module.css";
import { answerTo, isPlace, type Listings, place, useListings } from "./listings.ts";
import type { Question } from "./mcp.ts";
import { messages } from "./messages.ts";
import { FOLDER, linkTo, NEW_TYPES, readLink, readPlace } from "./services.ts";
import { Tree } from "./tree.tsx";

type Props = ThingViewProps<typeof AccountKind, readonly ["info"], File | undefined>;
type Held = Props["held"];

/** The file open in the view, for the composer beside it. */
const Open = plugin("catherder.google").pageSlot<{ title: string; url: string } | null>("open", { initial: null });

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
	shortcut: false,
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
	const { access, client, ready, status } = held.data.info;
	const { t } = useMessages(messages);
	if (!ready)
		return (
			<div className={css.start}>
				<p>{t("notReady")}</p>
				<OpenSetup client={client} />
			</div>
		);
	if (status !== "connected" || !access.includes("drive"))
		return (
			<div className={css.start}>
				{status === "connected" && <p>{t("noDrive")}</p>}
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

function Browser({ held, route, thing }: Pick<Props, "held" | "route" | "thing">) {
	const { email } = held.data.info;
	const { t } = useMessages(messages);
	const listings = useListings(held);
	const whole = useWholePlace();
	const [tree, showTree] = useState(true);
	/** The folders open in the tree. */
	const [open, setOpen] = useState<ReadonlySet<string>>(new Set(["root"]));
	const [settings, showSettings] = useState(false);
	const [creating, create] = useState(false);
	/** What is being typed over the address of the file with this ID; gone once another one is open. */
	const [typed, setTyped] = useState<{ readonly over: string; readonly text: string }>();
	const [problem, setProblem] = useState("");

	const file = listings.fileOf(route.value ?? place("root", t));
	const isFolder = file.mimeType === FOLDER;
	const path = listings.pathOf(file);
	/** Where a new file goes: the folder shown, or the open file's; My Drive for what is no folder of its own. */
	const folder = isFolder ? file : path.at(-2);
	const target = folder && !isPlace(folder.id) ? folder : undefined;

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
				<Button
					density="compact"
					iconStart={<AddIcon />}
					onClick={() => create(!creating)}
					aria-expanded={creating}
				>
					{t("create")}
				</Button>
			)}
			<IconButton aria-label={t("refresh")} title={t("refresh")} onClick={refresh}>
				<RefreshIcon />
			</IconButton>
		</>
	);
	return (
		<section className={css.shell} data-tree={tree} ref={whole}>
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
				<IconButton
					density="compact"
					aria-label={t("account")}
					title={t("account")}
					aria-pressed={settings}
					onClick={() => showSettings(!settings)}
				>
					<SettingsIcon />
				</IconButton>
			</header>
			<ErrorLine {...(problem ? { text: problem } : {})} />
			<div className={css.panes}>
				{creating && (
					<NewFile
						held={held}
						folder={target}
						onCancel={() => create(false)}
						onMade={(made) => {
							create(false);
							listings.refresh([target?.id ?? "root"]);
							show(made);
						}}
					/>
				)}
				<nav className={css.tree} aria-label={t("drive")}>
					<div className={css.actions}>{actions}</div>
					<Tree listings={listings} open={open} selected={file.id} onPick={show} onToggle={toggle} />
				</nav>
				<div className={css.viewer}>
					{settings && <AccountSettings held={held} readOnly={false} thing={thing} />}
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
		</section>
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

const TYPE_TEXT = {
	document: "document",
	spreadsheet: "spreadsheet",
	presentation: "presentation",
	folder: "newFolder",
} as const;

function NewFile({
	folder,
	held,
	onCancel,
	onMade,
}: {
	readonly folder: File | undefined;
	readonly held: Held;
	readonly onCancel: () => void;
	readonly onMade: (file: File) => void;
}) {
	const { t } = useMessages(messages);
	const action = useAction(held);
	const [type, setType] = useState<(typeof NEW_TYPES)[number]>("document");
	const [title, setTitle] = useState("");
	const [asked, setAsked] = useState<Question>();
	const [problem, setProblem] = useState("");
	const make = async (answer?: Answer) => {
		setProblem("");
		setAsked(undefined);
		const what = { type, title: title.trim() || t("untitled"), folder: folder?.id ?? "" };
		const made = await action.run((ctx) => held.can.write!.create({ ...what, ...(answer ? { answer } : {}) }, ctx));
		if (made.kind !== "done") return;
		if (made.value.kind === "file") onMade(made.value.file);
		else if (made.value.kind === "ask") setAsked(made.value.question);
		else setProblem(made.value.text);
	};
	return (
		<form
			className={css.new}
			aria-label={t("newTitle")}
			onSubmit={(event) => {
				event.preventDefault();
				void make();
			}}
		>
			<small>{folder ? t("folder", folder.title) : t("folder", t("myDrive"))}</small>
			<label>
				{t("type")}
				<select value={type} onChange={({ target }) => setType(target.value as typeof type)}>
					{NEW_TYPES.map((one) => (
						<option key={one} value={one}>
							{t(TYPE_TEXT[one])}
						</option>
					))}
				</select>
			</label>
			<label>
				{t("name")}
				<input value={title} placeholder={t("untitled")} onChange={({ target }) => setTitle(target.value)} />
			</label>
			<div className={css.row}>
				<Button type="submit" density="compact" pending={action.pending}>
					{t(action.pending ? "creating" : "createNow")}
				</Button>
				<Button hierarchy="tertiary" density="compact" onClick={onCancel}>
					{t("cancel")}
				</Button>
			</div>
			{asked && <Ask question={asked} onAnswer={(choice) => void make(answerTo(asked, choice))} />}
			<ErrorLine text={problem || action.error} />
		</form>
	);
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
