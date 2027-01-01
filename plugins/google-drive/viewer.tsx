import { Button } from "@earendil-works/elanor-react";
import { AddIcon, ErrorLine, plugin, useMessages, usePageSlot } from "@earendil-works/pi-roam/v1/web";
import { usePaneShown } from "@earendil-works/pi-roam/v1/web/layout";
import { type ComposerButtonProps, useSessionSide } from "@earendil-works/pi-roam/v1/web/transcript";
import { useEffect, useId, useLayoutEffect, useRef } from "react";
import { Ask } from "./connect.tsx";
import type { File } from "./contract.ts";
import css from "./google.module.css";
import { answerTo, isPlace, type Listings } from "./listings.ts";
import { messages } from "./messages.ts";
import { FOLDER, linkTo } from "./services.ts";

/** Lets the view reach over the padding around it: Pi's page and a pane each have their own. */
export function useWholePlace() {
	const view = useRef<HTMLDivElement>(null);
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

/** The file in Google's own page. The frame is signed in as whoever the browser is signed in as at Google. */
export function Viewer({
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

// Only the chat shortcut needs session context. Never offer a standalone file to an unrelated chat.
type Mention = { key: string; title: string; url: string; folder: boolean };
const Shown = plugin("catherder.google-drive").pageSlot<readonly Mention[]>("shown-files", { initial: [] });
export function useMention(file: File | undefined) {
	const key = useId();
	const visible = usePaneShown();
	const area = useSessionSide()?.area;
	const [, setShown] = usePageSlot(Shown, area);
	const title = file && !isPlace(file.id) ? file.title : "";
	const url = file ? linkTo(file) : "";
	const folder = file?.mimeType === FOLDER;
	useEffect(() => {
		if (!area || !visible || !title) return;
		setShown((before) => [...before, { key, title, url, folder }]);
		return () => setShown((before) => before.filter((one) => one.key !== key));
	}, [area, key, visible, title, url, folder, setShown]);
}

/** Under the message box while a file is open: puts its name and address into the message, for the agent. */
export function OpenFile({ insert }: ComposerButtonProps) {
	const [shown] = usePageSlot(Shown, useSessionSide()?.area);
	const open = shown.findLast((file) => !file.folder) ?? shown.at(-1);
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
