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
import { useEffect, useRef, useState } from "react";
import { Ask } from "./connect.tsx";
import type { AccountKind, Answer, File } from "./contract.ts";
import css from "./google.module.css";
import { FileIcon } from "./icons.tsx";
import { answerTo } from "./listings.ts";
import type { Question } from "./mcp.ts";
import { messages } from "./messages.ts";
import { FILE_MAX, FOLDER, mimeOf, type NewType } from "./services.ts";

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

/** Asks for the name of a new file or folder, and makes it. */
export function NewFile({
	folder,
	held,
	onClose,
	onMade,
	path,
	type,
}: {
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
	const action = useAction(held);
	const [, heading, untitled] = WORDS[type];
	const [title, setTitle] = useState<string>(t(untitled));
	const [asked, setAsked] = useState<Question>();
	const [problem, setProblem] = useState("");
	const name = useRef<HTMLInputElement>(null);
	const Frame = useNarrowViewport() ? SettingsDetailSheet : SheetFrame;
	// Typing replaces the name offered; Enter takes it.
	useEffect(() => {
		const later = requestAnimationFrame(() => {
			name.current?.focus();
			name.current?.select();
		});
		return () => cancelAnimationFrame(later);
	}, []);
	const make = async (answer?: Answer) => {
		if (action.pending) return;
		setProblem("");
		setAsked(undefined);
		const what = { type, title: title.trim() || t(untitled), folder };
		const made = await action.run((ctx) => held.can.write!.create({ ...what, ...(answer ? { answer } : {}) }, ctx));
		if (made.kind !== "done") return;
		if (made.value.kind === "file") onMade(made.value.file);
		else if (made.value.kind === "ask") setAsked(made.value.question);
		else setProblem(made.value.text);
	};
	return (
		<Frame onClose={onClose} title={t(heading)}>
			<form
				className={css.new}
				aria-label={t(heading)}
				onSubmit={(event) => {
					event.preventDefault();
					void make();
				}}
			>
				<Field.Root>
					<Field.Label>{t("name")}</Field.Label>
					<Input ref={name} value={title} onValueChange={(value: string) => setTitle(value)} autoComplete="off" />
				</Field.Root>
				<p className={css.where} title={path.join(" › ")}>
					<FileIcon mimeType={FOLDER} />
					<span>{path.join(" › ")}</span>
				</p>
				{asked && <Ask question={asked} onAnswer={(choice) => void make(answerTo(asked, choice))} />}
				<ErrorLine {...(problem || action.error ? { text: problem || action.error } : {})} />
				{problem && folder && !held.data.info.access.includes("organize") && (
					<p className={css.note}>{t("createHint")}</p>
				)}
				<div className={css.buttons}>
					<Button hierarchy="secondary" onClick={onClose}>
						{t("cancel")}
					</Button>
					<Button type="submit" pending={action.pending}>
						{t(action.pending ? "creating" : "createNow")}
					</Button>
				</div>
			</form>
		</Frame>
	);
}

type Sent = { readonly kind: "file"; readonly file: File } | { readonly kind: "failed"; readonly text: string };
type Uploaded = Sent | { readonly kind: "ask"; readonly question: Question };

/** The file's bytes as text, as Google's interface takes them. */
const encoded = (file: Blob) =>
	new Promise<string>((resolve, reject) => {
		const reader = new FileReader();
		reader.onload = () => resolve(String(reader.result).split(",")[1] ?? "");
		reader.onerror = () => reject(reader.error);
		reader.readAsDataURL(file);
	});

/** Sends files from this computer, one after the other, and says how it goes. */
export function useUploads(
	{ held, workspace }: { readonly held: Held; readonly workspace: WorkspaceId },
	onSent: (folder: string, file: File) => void,
) {
	const { t } = useMessages(messages);
	const action = useAction(held);
	const [now, setNow] = useState<{ readonly name: string; readonly at: number; readonly of: number }>();
	const [problems, setProblems] = useState<readonly { readonly name: string; readonly text: string }[]>([]);
	const [asked, setAsked] = useState<{ readonly question: Question; readonly answer: (choice: string) => void }>();

	const sendOne = async (file: globalThis.File, folder: string): Promise<Sent> => {
		const failed = (text: string): Sent => ({ kind: "failed", text });
		if (file.size > FILE_MAX) return failed(t("uploadTooLarge"));
		const what = {
			title: file.name,
			mimeType: file.type || "application/octet-stream",
			folder,
			content: await encoded(file),
		};
		let answer: Answer | undefined;
		for (;;) {
			const to = await action.overlap((ctx) => held.can.write!.uploadTo({ workspace }, ctx));
			if (to.kind !== "done") return failed(to.error);
			const response = await fetch(to.value.url, {
				method: "PUT",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ ...what, ...(answer ? { answer } : {}) }),
			});
			if (!response.ok) return failed(t("uploadFailed", response.status));
			const said = (await response.json()) as Uploaded;
			if (said.kind !== "ask") return said;
			const choice = await new Promise<string>((resolve) => setAsked({ question: said.question, answer: resolve }));
			setAsked(undefined);
			answer = answerTo(said.question, choice);
		}
	};
	const send = async (files: readonly globalThis.File[], folder: string) => {
		setProblems([]);
		for (const [at, file] of files.entries()) {
			setNow({ name: file.name, at: at + 1, of: files.length });
			const said = await sendOne(file, folder).catch(
				(error: unknown): Sent => ({
					kind: "failed",
					text: error instanceof Error ? error.message : String(error),
				}),
			);
			if (said.kind === "file") onSent(folder, said.file);
			else setProblems((before) => [...before, { name: file.name, text: said.text }]);
		}
		setNow(undefined);
	};
	const shown = (now || problems.length > 0) && (
		<div className={css.uploads}>
			{now && <output>{t("uploading", now.name, now.at, now.of)}</output>}
			{asked && <Ask question={asked.question} onAnswer={asked.answer} />}
			{problems.map(({ name, text }) => (
				<ErrorLine key={name} text={t("notUploaded", name, text)} />
			))}
			{!now && (
				<Button hierarchy="tertiary" density="compact" onClick={() => setProblems([])}>
					{t("dismiss")}
				</Button>
			)}
		</div>
	);
	return { send, sending: now !== undefined, shown };
}
