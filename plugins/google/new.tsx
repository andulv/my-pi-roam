// New in Drive: the menu of what can be made, the dialog asking for its name, and files sent from this computer.

import { Button, Field, Input } from "@earendil-works/elanor-react";
import type { WorkspaceId } from "@earendil-works/pi-roam/v1";
import {
	AddIcon,
	ErrorLine,
	Menu,
	SheetFrame,
	type ThingViewProps,
	UploadFileIcon,
	useAction,
	useMessages,
	useNarrowViewport,
	usePopup,
} from "@earendil-works/pi-roam/v1/web";
import { SettingsDetailSheet } from "@earendil-works/pi-roam/v1/web/things";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { Ask } from "./connect.tsx";
import type { AccountKind, Answer, File } from "./contract.ts";
import css from "./google.module.css";
import { FileIcon } from "./icons.tsx";
import { answerTo } from "./listings.ts";
import type { Question } from "./mcp.ts";
import { messages } from "./messages.ts";
import { FILE_MAX, FOLDER, mimeOf, type NewType } from "./services.ts";
import type { Said, Work } from "./work.tsx";

type Held = ThingViewProps<typeof AccountKind, readonly ["info"]>["held"];

/** What a person calls each type, a new one of it, and one nobody named. */
const WORDS = {
	folder: ["folder", "newFolder", "untitledFolder"],
	document: ["document", "newDocument", "untitledDocument"],
	spreadsheet: ["spreadsheet", "newSpreadsheet", "untitledSpreadsheet"],
	presentation: ["presentation", "newPresentation", "untitledPresentation"],
	form: ["form", "newForm", "untitledForm"],
} as const satisfies Record<NewType, readonly string[]>;
const FILES = ["document", "spreadsheet", "presentation", "form"] as const;

export function NewMenu({
	onMake,
	onUpload,
	uploading,
	where,
}: {
	readonly onMake: (type: NewType) => void;
	readonly onUpload: () => void;
	readonly uploading: boolean;
	/** The folder it goes into, by name. */
	readonly where: string;
}) {
	const { t } = useMessages(messages);
	const popup = usePopup();
	const item = (type: NewType) => (
		<Menu.Item key={type} icon={<FileIcon mimeType={mimeOf(type)} />} onClick={() => onMake(type)}>
			{t(WORDS[type][0])}
		</Menu.Item>
	);
	return (
		<Menu.Root popup={popup}>
			<Menu.Trigger render={<Button density="compact" className={css.create} iconStart={<AddIcon />} />}>
				{t("create")}
			</Menu.Trigger>
			<Menu.Portal>
				<Menu.Positioner align="start" sideOffset={4}>
					<Menu.Popup className={css.menu}>
						<Menu.Group>
							<Menu.GroupLabel className={css.where}>{t("newIn", where)}</Menu.GroupLabel>
							{item("folder")}
						</Menu.Group>
						<Menu.Separator />
						{FILES.map(item)}
						<Menu.Separator />
						<Menu.Item icon={<UploadFileIcon />} disabled={uploading} onClick={onUpload}>
							{t("upload")}
						</Menu.Item>
					</Menu.Popup>
				</Menu.Positioner>
			</Menu.Portal>
		</Menu.Root>
	);
}

/** Asks for a name: of what is made, or a new one. */
export function NameDialog({
	act,
	acting,
	allow,
	children,
	heading,
	initial,
	onClose,
	onName,
}: {
	/** The button's words, and those while it works. */
	readonly act: string;
	readonly acting: string;
	/** What to say under a refusal of Google's. */
	readonly allow: () => ReactNode;
	readonly children?: ReactNode;
	readonly heading: string;
	/** Selected, so that typing replaces it; of `Lease.pdf` only `Lease`. An empty name means this one. */
	readonly initial: string;
	readonly onClose: () => void;
	readonly onName: (name: string, answer?: Answer) => Promise<Said>;
}) {
	const { t } = useMessages(messages);
	const [title, setTitle] = useState(initial);
	const [asked, setAsked] = useState<Question>();
	const [problem, setProblem] = useState("");
	const [pending, setPending] = useState(false);
	const name = useRef<HTMLInputElement>(null);
	const Frame = useNarrowViewport() ? SettingsDetailSheet : SheetFrame;
	useEffect(() => {
		const later = requestAnimationFrame(() => {
			name.current?.focus();
			name.current?.setSelectionRange(0, /^.+(?=\.\w{1,5}$)/.exec(initial)?.[0].length ?? initial.length);
		});
		return () => cancelAnimationFrame(later);
	}, [initial]);
	const go = async (answer?: Answer) => {
		if (pending) return;
		setProblem("");
		setAsked(undefined);
		setPending(true);
		const said = await onName(title.trim() || initial, answer);
		setPending(false);
		if (said.kind === "ask") setAsked(said.question);
		else if (said.kind === "failed") setProblem(said.text);
	};
	return (
		<Frame onClose={onClose} title={heading}>
			<form
				className={css.new}
				aria-label={heading}
				onSubmit={(event) => {
					event.preventDefault();
					void go();
				}}
			>
				<Field.Root>
					<Field.Label>{t("name")}</Field.Label>
					<Input ref={name} value={title} onValueChange={(value: string) => setTitle(value)} autoComplete="off" />
				</Field.Root>
				{children}
				{asked && <Ask question={asked} onAnswer={(choice) => void go(answerTo(asked, choice))} />}
				{problem && <ErrorLine text={problem} />}
				{problem && allow()}
				<div className={css.buttons}>
					<Button hierarchy="secondary" onClick={onClose}>
						{t("cancel")}
					</Button>
					<Button type="submit" pending={pending}>
						{pending ? acting : act}
					</Button>
				</div>
			</form>
		</Frame>
	);
}

/** Makes a new file or folder under the name given. */
export function NewFile({
	allow,
	folder,
	held,
	onClose,
	onMade,
	path,
	type,
}: {
	readonly allow: () => ReactNode;
	/** The folder's ID; empty for My Drive. */
	readonly folder: string;
	readonly held: Held;
	readonly onClose: () => void;
	readonly onMade: (file: File) => void;
	/** The names of the folders down to it. */
	readonly path: readonly string[];
	readonly type: NewType;
}) {
	const { t } = useMessages(messages);
	const { overlap } = useAction(held);
	const [, heading, untitled] = WORDS[type];
	return (
		<NameDialog
			heading={t(heading)}
			act={t("createNow")}
			acting={t("creating")}
			initial={t(untitled)}
			// In My Drive itself Pi may make files in any case.
			allow={() => folder && allow()}
			onClose={onClose}
			onName={async (title, answer) => {
				const what = { type, title, folder, ...(answer ? { answer } : {}) };
				const made = await overlap((ctx) => held.can.write!.create(what, ctx));
				if (made.kind !== "done") return { kind: "failed", text: made.error };
				if (made.value.kind !== "file") return made.value;
				onMade(made.value.file);
				return { kind: "done" };
			}}
		>
			<p className={css.where} title={path.join(" › ")}>
				<FileIcon mimeType={FOLDER} />
				<span>{path.join(" › ")}</span>
			</p>
		</NameDialog>
	);
}

type Uploaded =
	| { readonly kind: "file"; readonly file: File }
	| { readonly kind: "failed"; readonly text: string }
	| { readonly kind: "ask"; readonly question: Question };

/** The file's bytes as text, as Google's interface takes them. */
const encoded = (file: Blob) =>
	new Promise<string>((resolve, reject) => {
		const reader = new FileReader();
		reader.onload = () => resolve(String(reader.result).split(",")[1] ?? "");
		reader.onerror = () => reject(reader.error);
		reader.readAsDataURL(file);
	});

/** Sends files from this computer, one after the other. */
export function useUploads(
	{ held, work, workspace }: { readonly held: Held; readonly work: Work; readonly workspace: WorkspaceId },
	onSent: (folder: string, file: File) => void,
) {
	const { t } = useMessages(messages);
	const { overlap } = useAction(held);
	const sendOne = async (file: globalThis.File, folder: string, answer?: Answer): Promise<Said> => {
		if (file.size > FILE_MAX) return { kind: "failed", text: t("uploadTooLarge") };
		const what = {
			title: file.name,
			mimeType: file.type || "application/octet-stream",
			folder,
			content: await encoded(file),
			...(answer ? { answer } : {}),
		};
		const to = await overlap((ctx) => held.can.write!.uploadTo({ workspace }, ctx));
		if (to.kind !== "done") return { kind: "failed", text: to.error };
		const response = await fetch(to.value.url, {
			method: "PUT",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify(what),
		});
		if (!response.ok) return { kind: "failed", text: t("uploadFailed", response.status) };
		const said = (await response.json()) as Uploaded;
		if (said.kind !== "file") return said;
		onSent(folder, said.file);
		return { kind: "done" };
	};
	return (files: readonly globalThis.File[], folder: string) =>
		work.run(
			files.map((file) => ({ name: file.name, run: (answer) => sendOne(file, folder, answer) })),
			{
				doing: (name, at, of) => t("uploading", name, at, of),
				failed: (name, why) => t("notUploaded", name, why),
				done: (count) => ({ text: t("uploaded", count, files[0]?.name ?? "") }),
			},
		);
}
