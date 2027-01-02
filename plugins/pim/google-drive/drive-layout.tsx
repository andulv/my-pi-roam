import { plugin, useMessages, usePageSlot, type ViewRoute } from "@earendil-works/pi-roam/v1/web";
import {
	activatePane,
	applyPaneEdit,
	closePanes,
	openPane,
	type Pane,
	type PaneId,
	PaneLayout,
	type PaneNode,
	panesOf,
	paneTree,
} from "@earendil-works/pi-roam/v1/web/layout";
import { type ReactNode, useLayoutEffect, useRef } from "react";
import type { File } from "./contract.ts";
import css from "./google.module.css";
import { DriveIcon } from "./icons.tsx";
import { type Listings, unnamed } from "./listings.ts";
import { messages } from "./messages.ts";
import { FOLDER } from "./services.ts";
import { useMention, useWholePlace, Viewer } from "./viewer.tsx";

const main = "drive" as PaneId;
const prefix = "file:";
const paneOf = (file: File) => `${prefix}${file.id}` as PaneId;
// Only the primary browser has a route. The page keeps the layout, not cached Google data.
type Layout = { tree: PaneNode; focused: PaneId; location: Pick<File, "id" | "mimeType"> | undefined };
const layout = plugin("catherder.google-drive").pageSlot<Layout>("drive-layout", {
	initial: { tree: paneTree([main]), focused: main, location: undefined },
});
export function DriveLayout({
	route,
	scope,
	email,
	current,
	listings,
	children,
}: {
	route: ViewRoute<File | undefined>;
	scope: string;
	email: string;
	current: File | undefined;
	listings: Listings;
	children: (open: (file: File) => void, gone: (file: File) => void) => ReactNode;
}) {
	const { t } = useMessages(messages);
	const whole = useWholePlace();
	const [{ tree, focused, location }, set] = usePageSlot(layout, scope);
	// Resume only when the host remounts without an address. A link or Back takes precedence
	// and must reveal the browser, even if an editor currently covers it.
	const first = useRef(true);
	useLayoutEffect(() => {
		const resume = first.current && !route.value && location;
		first.current = false;
		if (resume) route.replace(unnamed(resume.id, resume.mimeType));
		else if (route.value?.id !== location?.id) {
			const next = route.value && { id: route.value.id, mimeType: route.value.mimeType };
			set((old) => ({ tree: activatePane(old.tree, main), focused: main, location: next }));
		}
	}, [route, location, set]);
	function open(file: File) {
		if (file.mimeType === FOLDER) return;
		listings.remember(file);
		const pane = paneOf(file);
		// Prefer a group beside Drive, without creating a split. Existing tabs stay put.
		set((old) => ({
			...old,
			tree: openPane(old.tree, pane, old.tree.kind === "split" ? main : undefined),
			focused: pane,
		}));
	}
	function close(ids: readonly PaneId[]) {
		set((old) => {
			const { tree, focus } = closePanes(
				old.tree,
				ids.filter((id) => id !== main),
				old.focused,
			);
			return { ...old, tree, focused: focus ?? main };
		});
	}
	const fileOf = (pane: PaneId) => listings.fileOf(unnamed(pane.slice(prefix.length), ""));
	useMention(focused === main ? current : fileOf(focused));
	const panes: Pane[] = panesOf(tree).map((pane) => {
		if (pane === main)
			return {
				pane,
				title: t("drive"),
				icon: DriveIcon,
				closable: false,
				keepMounted: true,
				content: children(open, (file) => {
					if (!file.shortcut) close([paneOf(file)]);
				}),
			};
		const file = fileOf(pane);
		return {
			pane,
			title: file.title || t("drive"),
			icon: DriveIcon,
			closable: true,
			keepMounted: true,
			content: (
				<section className={css.shell}>
					<div className={css.file}>
						{file.mimeType === FOLDER ? (
							<p>{t("fileUnavailable")}</p>
						) : (
							<Viewer email={email} file={file} listings={listings} />
						)}
					</div>
				</section>
			),
		};
	});
	return (
		<div className={css.layout} ref={whole} data-single={panes.length === 1 || undefined}>
			<PaneLayout
				panes={panes}
				tree={tree}
				focused={focused}
				onClose={close}
				onChange={(edit) => set((old) => ({ ...old, tree: applyPaneEdit(old.tree, edit) }))}
				onFocus={(focused) => set((old) => ({ ...old, focused }))}
			/>
		</div>
	);
}
