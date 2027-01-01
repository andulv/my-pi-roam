import { Markdown } from "@earendil-works/elanor-markdown/react";
import { IconButton, Modal } from "@earendil-works/elanor-react";
import { FileTypes } from "@earendil-works/pi-roam/v1/files";
import {
	ChevronLeftIcon,
	ChevronRightIcon,
	CloseIcon,
	CodeText,
	codeLanguage,
	DownloadIcon,
	OpenInFullIcon,
	useAction,
	useRegistry,
	useSheet,
} from "@earendil-works/pi-roam/v1/web";
import { type FileViewer, FileViewers, type ViewedFile, type ViewerStatus } from "@earendil-works/pi-roam/v1/web/files";
import { CommandScopeProvider, useOverlayCommandScope } from "@earendil-works/pi-roam/v1/web/kit";
import { createContext, type KeyboardEvent, type ReactNode, useContext, useEffect, useMemo, useState } from "react";
import s from "./attachments.module.css";
import type { Letter } from "./contract.ts";
import { safeMarkup } from "./markup.ts";
import type { Held } from "./web.tsx";

type FilePart = Letter["files"][number];
export type Parts = Pick<Letter, "id" | "files">;
type Source = { held: Held; message: Parts };
export const OpenAttachment = createContext<((message: Parts, index: number) => void) | undefined>(undefined);

function formatSize(bytes: number) {
	return bytes < 1024
		? `${bytes} B`
		: bytes < 1024 * 1024
			? `${Math.ceil(bytes / 1024)} KB`
			: `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function filename(file: FilePart) {
	return file.name.replace(/[\\/\r\n\t\u202a-\u202e\u2066-\u2069]/g, "_");
}
function save(file: FilePart, content: Uint8Array) {
	const url = URL.createObjectURL(new Blob([new Uint8Array(content)], { type: "application/octet-stream" }));
	const link = document.createElement("a");
	link.href = url;
	link.download = filename(file);
	link.click();
	setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function useSave({ held, message }: Source) {
	const action = useAction(held);
	const [error, setError] = useState("");
	const download = async (file: FilePart) => {
		setError("");
		const result = await action.run((ctx) => held.can.read!.download({ id: message.id, part: file.part }, ctx));
		if (result.kind !== "done") return;
		if (result.value.content) save(file, result.value.content);
		else setError(result.value.error || "Download failed.");
	};
	return { download, pending: action.pending, error: action.error || error };
}

export function Attachments({ held, message }: Source) {
	const { files } = message;
	const open = useContext(OpenAttachment);
	const sheet = useSheet();
	const [index, select] = useState(0);
	function dialog(index: number) {
		select(index);
		sheet.open("attachment");
	}
	const { download, pending, error } = useSave({ held, message });
	return (
		<>
			<div className={s.files}>
				{files.map((file, i) => (
					<div className={s.row} key={file.part}>
						<button
							type="button"
							title={open ? `Open ${filename(file)} in tab · Shift-click for dialog` : filename(file)}
							aria-label={`Preview ${filename(file)}`}
							onClick={(e) => (open && !e.shiftKey ? open(message, i) : dialog(i))}
						>
							<span>{filename(file)}</span>
							{file.size > 0 && <small title="Encoded size in message">{formatSize(file.size)}</small>}
						</button>
						{open && (
							<button
								type="button"
								aria-label={`Open ${filename(file)} in dialog`}
								title="Open in dialog"
								onClick={() => dialog(i)}
							>
								<OpenInFullIcon />
							</button>
						)}
						<button
							type="button"
							title="Download"
							disabled={pending}
							aria-label={`Download ${filename(file)}`}
							onClick={() => download(file)}
						>
							<DownloadIcon />
						</button>
					</div>
				))}
			</div>
			{error && <small role="alert">{error}</small>}
			{sheet.isOpen("attachment") && <Preview {...{ held, message, index, select }} close={sheet.close} />}
		</>
	);
}

export function Preview({
	held,
	message,
	index,
	select,
	close,
	docked = false,
}: Source & { index: number; select: (index: number) => void; close?: () => void; docked?: boolean }) {
	const sheet = useSheet();
	const files = message.files;
	const file = files[index];
	const name = filename(file);
	const move = (by: number) => select((index + by + files.length) % files.length);
	const keys = (event: KeyboardEvent<HTMLElement>) => {
		if (
			files.length < 2 ||
			event.altKey ||
			event.ctrlKey ||
			event.metaKey ||
			event.shiftKey ||
			event.defaultPrevented ||
			!(event.target instanceof Element) ||
			!event.currentTarget.contains(event.target) ||
			event.target.closest("audio,video")
		)
			return;
		if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
		event.preventDefault();
		move(event.key === "ArrowLeft" ? -1 : 1);
	};
	const controls = files.length > 1 && (
		<>
			<IconButton aria-label="Previous attachment" hierarchy="tertiary" onClick={() => move(-1)}>
				<ChevronLeftIcon />
			</IconButton>
			<span aria-live="polite">
				{index + 1} / {files.length}
			</span>
			<IconButton aria-label="Next attachment" hierarchy="tertiary" onClick={() => move(1)}>
				<ChevronRightIcon />
			</IconButton>
		</>
	);
	// Keep one copy of the part while switching between the pane and dialog.
	const content = usePreviewContent({ held, message, file });
	if (!docked || sheet.isOpen("expanded"))
		return (
			<Dialog close={docked ? sheet.close : close!} keys={keys} name={name} controls={controls}>
				{content}
			</Dialog>
		);
	return (
		<section aria-label="Attachment preview" className={s.pane} onKeyDown={keys}>
			<div className={s.bar}>
				<strong className={s.title} title={name}>
					{name}
				</strong>
				{controls}
				<IconButton
					aria-label="Expand preview"
					title="Open in dialog"
					hierarchy="tertiary"
					onClick={() => sheet.open("expanded")}
				>
					<OpenInFullIcon />
				</IconButton>
				{close && (
					<IconButton aria-label="Close preview" hierarchy="tertiary" onClick={close}>
						<CloseIcon />
					</IconButton>
				)}
			</div>
			{content}
		</section>
	);
}
function Dialog({
	name,
	controls,
	children,
	keys,
	close,
}: {
	name: string;
	controls: ReactNode;
	children: ReactNode;
	keys: (event: KeyboardEvent<HTMLElement>) => void;
	close: () => void;
}) {
	const scope = useOverlayCommandScope();
	return (
		<Modal.Root
			open
			onOpenChange={(open) => {
				if (!open) close();
			}}
		>
			<Modal.Portal>
				<Modal.Backdrop variant="blur" />
				<Modal.Viewport>
					<Modal.Popup ref={scope.ref} className={s.preview} onKeyDown={keys}>
						<CommandScopeProvider scope={scope}>
							<div className={s.bar}>
								<Modal.Title className={s.title} title={name}>
									{name}
								</Modal.Title>
								{controls}
								<Modal.Close render={<IconButton aria-label="Close preview" hierarchy="tertiary" />}>
									<CloseIcon />
								</Modal.Close>
							</div>
							{children}
						</CommandScopeProvider>
					</Modal.Popup>
				</Modal.Viewport>
			</Modal.Portal>
		</Modal.Root>
	);
}

const textExtensions = new Set(
	"txt log csv tsv ics vcf json jsonl xml yaml yml toml ini cfg conf sql py rs go java sh js jsx mjs cjs ts tsx php rb css c cpp h hpp cs swift kt diff patch".split(
		" ",
	),
);
const mediaViewers = new Set(["pi.files.picture", "pi.files.pdf", "pi.files.sound", "pi.files.video"]);

// Only pass bytes to Pi's inert media viewers. Never run a page, SVG, or a third-party
// viewer on an arbitrary mail part. MIME is a hint for names without extensions.
function useFormat(file: FilePart) {
	const viewers = useRegistry(FileViewers);
	const types = useRegistry(FileTypes);
	const mime = file.mime?.toLowerCase();
	const suffix = /\.([^.]+)$/.exec(filename(file))?.[1].toLowerCase();
	const extension =
		suffix ?? Array.from(types?.values() ?? []).find((item) => item.value.type === mime)?.value.extension ?? "";
	if (["htm", "html"].includes(extension) || (!suffix && mime === "text/html")) return "html";
	if (["md", "markdown", "mkd", "mdown"].includes(extension)) return "markdown";
	if (textExtensions.has(extension) || (!suffix && mime?.startsWith("text/"))) return "text";
	const viewer = Array.from(viewers?.values() ?? []).find(
		({ value }) => mediaViewers.has(value.viewer) && value.extensions.includes(extension),
	)?.value;
	const type = types?.get(extension)?.value.type;
	return viewer &&
		type &&
		/^(image\/(?:png|jpeg|gif|webp|avif|bmp|x-icon)|application\/pdf|audio\/[\w.+-]+|video\/[\w.+-]+)$/.test(type)
		? { viewer, type }
		: undefined;
}

function usePreviewContent({ held, message, file }: Source & { file: FilePart }) {
	const format = useFormat(file);
	const { download, pending, error } = useSave({ held, message });
	const { overlap } = useAction(held);
	const read = held.can.read!;
	const [loaded, setLoaded] = useState<{ file: FilePart; content?: Uint8Array; failure?: string }>();
	const { content, failure } = loaded?.file === file ? loaded : {};
	const supported = !!format;
	useEffect(() => {
		setLoaded(undefined);
		if (!supported) return;
		let active = true;
		// Wait through any immediately replayed mount before starting extraction.
		queueMicrotask(async () => {
			if (!active) return;
			const result = await overlap((ctx) => read.download({ id: message.id, part: file.part }, ctx));
			if (!active) return;
			if (result.kind === "failed") setLoaded({ file, failure: result.error });
			else if (result.value.content) setLoaded({ file, content: result.value.content });
			else setLoaded({ file, failure: result.value.error || "Attachment unavailable." });
		});
		return () => {
			active = false;
		};
	}, [read, overlap, message.id, file, supported]);
	const name = filename(file);
	return (
		<>
			<div key={file.part} className={s.stage}>
				{!format ? (
					<p>Preview unavailable for this file type. Use Download to save it.</p>
				) : failure ? (
					<p role="alert">{failure}</p>
				) : !content ? (
					<p>Opening attachment…</p>
				) : typeof format === "string" ? (
					<TextContent {...{ content, format, name }} />
				) : (
					<Native {...format} {...{ content, name }} />
				)}
			</div>
			<div className={s.foot}>
				<output>{error || (content ? formatSize(content.byteLength) : "")}</output>
				<button
					type="button"
					disabled={pending || (supported && !failure && !content)}
					onClick={() => (content ? save(file, content) : download(file))}
				>
					<DownloadIcon />
					Download
				</button>
			</div>
		</>
	);
}

// Use the Files pane's Markdown renderer with URLs disabled (no tracking pixels).
const blockUrls = () => null;
function TextContent({ content, format, name }: { content: Uint8Array; format: string; name: string }) {
	const text = useMemo(() => {
		if (content.length > 1024 * 1024 || content.includes(0)) return;
		try {
			return new TextDecoder("utf-8", { fatal: true }).decode(content);
		} catch {
			return;
		}
	}, [content]);
	if (text === undefined) return <p>Only UTF-8 text up to 1 MiB can be previewed.</p>;
	if (format === "html")
		return <iframe sandbox="" title="Attachment · remote content blocked" srcDoc={safeMarkup(text)} />;
	if (format === "markdown")
		return (
			<div className={s.prose}>
				<Markdown text={text} urlTransform={blockUrls} />
			</div>
		);
	return (
		<pre className={s.text}>
			<CodeText code={text} language={codeLanguage(name)} />
		</pre>
	);
}

function Native({
	content,
	name,
	type,
	viewer,
}: {
	content: Uint8Array;
	name: string;
	type: string;
	viewer: FileViewer;
}) {
	const [file, setFile] = useState<ViewedFile & { src: string }>();
	const [status, setStatus] = useState<ViewerStatus>({ kind: "loading" });
	useEffect(() => {
		if (type === "application/pdf" && new TextDecoder().decode(content.subarray(0, 5)) !== "%PDF-") {
			setStatus({ kind: "failed", text: "This is not a valid PDF." });
			return;
		}
		const url = URL.createObjectURL(new Blob([new Uint8Array(content)], { type }));
		setFile({
			src: url,
			name,
			path: name,
			size: content.length,
			url: async () => url,
			text: async () => undefined,
			page: async () => {
				throw new Error("No live pages in Mail.");
			},
		});
		return () => URL.revokeObjectURL(url);
	}, [content, type, name]);
	// Files fetches PDF and image bytes again from file.url(). Some tabs allow
	// blob: in frames and pictures but not in fetch. Reuse the original object URL
	// without relying on browser-specific error text or requesting the part again.
	if (status.kind === "failed") {
		if (file && viewer.viewer === "pi.files.pdf" && type === "application/pdf" && navigator.pdfViewerEnabled)
			return <iframe title={name} src={file.src} />;
		if (file && viewer.viewer === "pi.files.picture" && type.startsWith("image/"))
			return <DirectPicture src={file.src} name={name} />;
		return <p role="alert">{status.text}</p>;
	}
	const Viewer = viewer.component;
	return (
		<>
			{status.kind === "loading" && <p>Preparing preview…</p>}
			{file && <Viewer file={file} onStatus={setStatus} />}
		</>
	);
}

function DirectPicture({ src, name }: { src: string; name: string }) {
	const [failed, fail] = useState(false);
	const [zoom, toggle] = useState(false);
	if (failed) return <p role="alert">This image couldn’t be displayed. Use Download to save it.</p>;
	return (
		<button
			type="button"
			className={s.picture}
			aria-label={zoom ? "Fit image" : "Zoom image"}
			aria-pressed={zoom}
			onClick={() => toggle(!zoom)}
		>
			<img src={src} alt={name} onError={() => fail(true)} />
		</button>
	);
}
