// Google Drive beside the chat: the tree, the file in Google's own editor, and its name for the message.
import { Button, IconButton } from "@earendil-works/elanor-react";
import { PI_WORKSPACE, type ThingId } from "@earendil-works/pi-roam/v1";
import {
	AddIcon,
	ChevronLeftIcon,
	ChevronRightIcon,
	DescriptionIcon,
	DraftIcon,
	ErrorLine,
	ExpandMoreIcon,
	FolderIcon,
	ImageIcon,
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
	ViewColumn2Icon,
} from "@earendil-works/pi-roam/v1/web";
import type { ComposerButtonProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { type FormEvent, useEffect, useState } from "react";
import { AccountSettings, Ask, Connect } from "./connect.tsx";
import { type AccountKind, type Answer, DRIVES, type File, SHARED } from "./contract.ts";
import css from "./google.module.css";
import type { Question } from "./mcp.ts";
import { messages } from "./messages.ts";
import { FOLDER, linkTo, NEW_TYPES, readLink } from "./services.ts";

type Props = ThingViewProps<typeof AccountKind, readonly ["info"], File | undefined>;
type Held = Props["held"];

/** The file open in the view, for the composer beside it. */
const Open = plugin("catherder.google").pageSlot<{ title: string; url: string } | null>("open", { initial: null });

const NATIVE = "application/vnd.google-apps.";
/** The address carries the file: its type where the address needs it, and its ID. */
export const DriveRoute: RouteShape<File | undefined> = {
	parse: ([type, id, ...inner]) => {
		if (type === undefined) return { value: undefined, inner: [] };
		if (!/^[a-z]+$/.test(type) || !id || !readLink(id)) return undefined;
		return { value: { id, title: "", mimeType: type === "file" ? "" : NATIVE + type }, inner };
	},
	format: (file) =>
		file ? [file.mimeType.startsWith(NATIVE) ? file.mimeType.slice(NATIVE.length) : "file", file.id] : [],
};

const answerTo = ({ field, key, state }: Question, choice: string): Answer => ({ field, key, state, choice });

function FileIcon({ mimeType }: { readonly mimeType: string }) {
	const type = mimeType.startsWith(NATIVE) ? mimeType.slice(NATIVE.length) : mimeType.split("/")[0];
	const Icon =
		type === "folder"
			? FolderIcon
			: type === "document"
				? DescriptionIcon
				: type === "spreadsheet"
					? ViewColumn2Icon
					: type === "presentation"
						? ViewAgendaIcon
						: type === "image"
							? ImageIcon
							: DraftIcon;
	return (
		<span className={css.icon} data-type={type}>
			<Icon />
		</span>
	);
}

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

function Browser({ held, route, thing }: Pick<Props, "held" | "route" | "thing">) {
	const { email } = held.data.info;
	const { t } = useMessages(messages);
	const [tree, showTree] = useState(true);
	const [settings, showSettings] = useState(false);
	const [creating, create] = useState(false);
	const [version, refresh] = useState(0);
	const [input, setInput] = useState("");
	const [problem, setProblem] = useState("");
	/** What the tree and Google said about files, which the address doesn't carry. */
	const [known, know] = useState<Readonly<Record<string, File>>>({});
	const file = route.value && (known[route.value.id] ?? route.value);
	const show = (next: File) => {
		know((before) => ({ ...before, [next.id]: next }));
		route.go(next);
		showSettings(false);
		setProblem("");
	};
	const openInput = (event: FormEvent) => {
		event.preventDefault();
		const link = readLink(input);
		setProblem(link ? "" : t("notALink"));
		if (!link) return;
		setInput("");
		showSettings(false);
		route.go({ ...link, title: "" });
	};
	const url = file && linkTo(file, email);
	const inFolder = file?.mimeType === FOLDER ? file : undefined;
	return (
		<section className={css.shell} data-section={file && !inFolder ? "viewer" : "explorer"} data-tree={tree}>
			<header className={css.bar}>
				<IconButton
					aria-label={t(tree ? "hideTree" : "showTree")}
					title={t(tree ? "hideTree" : "showTree")}
					onClick={() => showTree(!tree)}
				>
					{tree ? <ChevronLeftIcon /> : <ChevronRightIcon />}
				</IconButton>
				<span className={css.account}>{email}</span>
				<form onSubmit={openInput}>
					<input
						aria-label={t("paste")}
						placeholder={t("paste")}
						value={input}
						onChange={({ target }) => setInput(target.value)}
					/>
					<Button type="submit" density="compact" disabled={input.trim() === ""}>
						{t("go")}
					</Button>
				</form>
				{url && (
					<a href={url} target="_blank" rel="noopener noreferrer" title={t("openTab")}>
						<OpenInNewIcon /> <span>{t("openTab")}</span>
					</a>
				)}
				<IconButton
					aria-label={t("account")}
					title={t("account")}
					aria-pressed={settings}
					onClick={() => showSettings(!settings)}
				>
					<SettingsIcon />
				</IconButton>
			</header>
			<ErrorLine text={problem} />
			<div className={css.panes}>
				<nav className={css.tree} aria-label={t("drive")}>
					<div className={css.row}>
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
						<IconButton aria-label={t("refresh")} title={t("refresh")} onClick={() => refresh(version + 1)}>
							<RefreshIcon />
						</IconButton>
					</div>
					{creating && (
						<NewFile
							held={held}
							folder={inFolder}
							onCancel={() => create(false)}
							onMade={(made) => {
								create(false);
								refresh(version + 1);
								show(made);
							}}
						/>
					)}
					<ul>
						{(
							[
								["root", "myDrive"],
								[SHARED, "shared"],
								[DRIVES, "drives"],
							] as const
						).map(([id, name]) => (
							<Folder
								key={id}
								held={held}
								folder={{ id, title: t(name), mimeType: FOLDER }}
								root
								selected={file?.id}
								version={version}
								onPick={show}
							/>
						))}
					</ul>
				</nav>
				<div className={css.viewer}>
					{settings && <AccountSettings held={held} readOnly={false} thing={thing} />}
					{/* Kept under the settings: what is being written in the frame stays. */}
					<div className={css.file} hidden={settings}>
						{file ? (
							<Viewer
								key={file.id}
								held={held}
								file={file}
								onFound={(found) => know((before) => ({ ...before, [file.id]: found }))}
							/>
						) : (
							<div className={css.start}>
								<p>{t("pick")}</p>
								<p className={css.note}>{t("frameNote")}</p>
							</div>
						)}
					</div>
				</div>
			</div>
			{file && (
				<Button
					className={css.back}
					hierarchy="secondary"
					iconStart={<ChevronLeftIcon />}
					onClick={() => route.go(undefined)}
				>
					{t("explorer")}
				</Button>
			)}
		</section>
	);
}

type Listing = Awaited<ReturnType<NonNullable<Held["can"]["read"]>["browse"]>>;

/** A folder of the tree. It asks Google once it is opened, and again on Refresh. */
function Folder({
	folder,
	held,
	onPick,
	root = false,
	selected,
	version,
}: {
	readonly folder: File;
	readonly held: Held;
	readonly onPick: (file: File) => void;
	readonly root?: boolean;
	readonly selected: string | undefined;
	readonly version: number;
}) {
	const { t } = useMessages(messages);
	const { overlap } = useAction(held);
	const read = held.can.read;
	const [open, setOpen] = useState(root && folder.id === "root");
	const [answer, setAnswer] = useState<Answer>();
	const [again, tryAgain] = useState(0);
	const [found, setFound] = useState<Listing>();
	// biome-ignore lint/correctness/useExhaustiveDependencies: `version` and `again` ask once more for the same folder.
	useEffect(() => {
		if (!open || !read) return;
		let current = true;
		void overlap((ctx) => read.browse({ folder: folder.id, ...(answer ? { answer } : {}) }, ctx)).then((result) => {
			if (!current) return;
			setFound(result.kind === "done" ? result.value : { kind: "failed", text: result.error });
		});
		return () => {
			current = false;
		};
	}, [open, read, overlap, folder.id, answer, version, again]);
	return (
		<li>
			<div className={css.entry} data-selected={selected === folder.id}>
				{/* For the mouse. The name beside it opens and closes too. */}
				<button type="button" className={css.twist} aria-hidden tabIndex={-1} onClick={() => setOpen(!open)}>
					{open ? <ExpandMoreIcon /> : <ChevronRightIcon />}
				</button>
				<button
					type="button"
					aria-expanded={open}
					onClick={() => {
						const chosen = root || selected === folder.id;
						setOpen(!chosen || !open);
						if (!chosen) onPick(folder);
					}}
				>
					<FileIcon mimeType={FOLDER} /> <span>{folder.title}</span>
				</button>
			</div>
			{open && (
				<ul>
					{!found && <li className={css.note}>{t("loading")}</li>}
					{found?.kind === "failed" && (
						<li role="alert">
							{found.text}{" "}
							<Button hierarchy="tertiary" density="compact" onClick={() => tryAgain(again + 1)}>
								{t("retry")}
							</Button>
						</li>
					)}
					{found?.kind === "ask" && (
						<li>
							<Ask
								question={found.question}
								onAnswer={(choice) => setAnswer(answerTo(found.question, choice))}
							/>
						</li>
					)}
					{found?.kind === "files" && found.files.length === 0 && <li className={css.note}>{t("empty")}</li>}
					{found?.kind === "files" &&
						found.files.map((file) =>
							file.mimeType === FOLDER ? (
								<Folder key={file.id} {...{ held, onPick, selected, version }} folder={file} />
							) : (
								<li key={file.id}>
									<div className={css.entry} data-selected={selected === file.id}>
										<button
											type="button"
											className={css.leaf}
											onClick={() => onPick(file)}
											title={file.title}
										>
											<FileIcon mimeType={file.mimeType} /> <span>{file.title || t("untitled")}</span>
										</button>
									</div>
								</li>
							),
						)}
					{found?.kind === "files" && found.more && <li className={css.note}>{t("more")}</li>}
				</ul>
			)}
		</li>
	);
}

/** The file in Google's own page. The frame is signed in as whoever the browser is signed in as at Google. */
function Viewer({
	file,
	held,
	onFound,
}: {
	readonly file: File;
	readonly held: Held;
	readonly onFound: (file: File) => void;
}) {
	const { email } = held.data.info;
	const { t } = useMessages(messages);
	const { overlap } = useAction(held);
	const read = held.can.read;
	const [answer, setAnswer] = useState<Answer>();
	const [asked, setAsked] = useState<Question>();
	const [problem, setProblem] = useState("");
	const known = file.title !== "";
	// A pasted address or a reload names the file by its ID alone.
	// biome-ignore lint/correctness/useExhaustiveDependencies: asked once per file and answer, not when `onFound` changes.
	useEffect(() => {
		if (known || !read) return;
		let current = true;
		void overlap((ctx) => read.find({ id: file.id, ...(answer ? { answer } : {}) }, ctx)).then((result) => {
			if (!current) return;
			setAsked(undefined);
			if (result.kind === "failed") setProblem(result.error);
			else if (result.value.kind === "failed") setProblem(result.value.text);
			else if (result.value.kind === "ask") setAsked(result.value.question);
			// A shortcut leads to another file: it stays under the ID that was asked for.
			else onFound({ ...result.value.file, title: result.value.file.title || file.id });
		});
		return () => {
			current = false;
		};
	}, [known, read, overlap, file.id, answer]);
	const [, setOpen] = usePageSlot(Open);
	const url = linkTo(file, email);
	useEffect(() => {
		if (known) setOpen({ title: file.title, url: linkTo(file) });
		return () => setOpen(null);
	}, [known, file, setOpen]);
	const frame = file.mimeType ? linkTo(file, email, true) : "";
	return (
		<>
			{asked && <Ask question={asked} onAnswer={(choice) => setAnswer(answerTo(asked, choice))} />}
			<ErrorLine text={frame ? "" : problem} />
			{file.mimeType === FOLDER ? (
				<div className={css.start}>
					<p>{t("folder", file.title)}</p>
					<p className={css.note}>{t("folderNote")}</p>
					<a href={url} target="_blank" rel="noopener noreferrer">
						{t("openTab")}
					</a>
				</div>
			) : (
				frame && (
					<iframe
						src={frame}
						title={file.title || t("drive")}
						allow="clipboard-read; clipboard-write; fullscreen"
					/>
				)
			)}
		</>
	);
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
			{folder && <small>{t("folder", folder.title)}</small>}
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
