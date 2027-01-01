// A file gets its own session tab. The folder browser never navigates to it and can close independently.
import { checkValue, obj, type Static, str, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import {
	plugin,
	type RouteShape,
	type ThingViewProps,
	useMessages,
	usePageSlot,
	useThing,
} from "@earendil-works/pi-roam/v1/web";
import { type SideTabNameProps, sidePart, useSessionSide } from "@earendil-works/pi-roam/v1/web/transcript";
import { useEffect } from "react";
import { type AccountId, AccountKind, type File, type Info } from "./contract.ts";
import css from "./google.module.css";
import { DriveIcon } from "./icons.tsx";
import { unnamed, useListings } from "./listings.ts";
import { messages } from "./messages.ts";
import { FOLDER, linkTo } from "./services.ts";
import { useMention, useWholePlace, Viewer } from "./viewer.tsx";

export function canBrowse({ view, status, access }: Info) {
	return view === "off" ? status === "connected" && access.includes("drive") : view === "connected";
}

// Like Drive's own address, identify the file by ID, never by a supplied iframe URL or title.
const Target = obj({
	workspace: str<WorkspaceId>({ pattern: "^[\\w-]+$" }),
	thing: str<AccountId>({ pattern: "^[\\w-]+$" }),
	id: str({ pattern: "^[\\w-]{10,}$" }),
});
type Target = Static<typeof Target>;
const drive = plugin("catherder.google-drive");
const token = drive.sidePart<Target | undefined>("file");
const title = drive.pageSlot<string | undefined>("file-title", { initial: undefined });
const route: RouteShape<Target | undefined> = {
	parse: ([workspace, thing, id, ...inner]) => {
		const value = { workspace, thing, id };
		return checkValue(Target, value) === undefined ? { value: value as Target, inner } : undefined;
	},
	format: (value) => (value ? [value.workspace, value.thing, value.id] : []),
};

export function useOpenFile(workspace: WorkspaceId, thing: AccountId, email: string) {
	const side = useSessionSide();
	return {
		inSession: !!side,
		open(file: File) {
			if (file.mimeType === FOLDER) return;
			if (side) side.open(token, { workspace, thing, id: file.id });
			else window.open(linkTo(file, email), "_blank", "noopener,noreferrer");
		},
	};
}

const keyOf = (session: string, target: Target) => [session, target.workspace, target.thing, target.id].join("/");
function TabName({ session, value, onName }: SideTabNameProps<Target | undefined>) {
	const [name] = usePageSlot(title, value && keyOf(session, value));
	useEffect(() => onName(name), [onName, name]);
	return null;
}
export const filePart = sidePart({
	token,
	title: messages.message("drive"),
	icon: DriveIcon,
	placement: "grouped",
	opens: "open",
	tabs: "each",
	keepMounted: true,
	route,
	tabName: TabName,
	component: ({ session, route: { value } }) => {
		const { t } = useMessages(messages);
		if (!value) return <p>{t("fileUnavailable")}</p>;
		const part = keyOf(session, value);
		return <FilePane key={part} part={part} target={value} />;
	},
});

function FilePane({ target: { workspace, thing, id }, part }: { target: Target; part: string }) {
	const { t } = useMessages(messages);
	const hold = useThing(AccountKind, workspace, thing, ["info"]);
	if (hold.kind === "loading") return <p>{t("loading")}</p>;
	if (hold.kind !== "ready" || !hold.held.can.read || !canBrowse(hold.held.data.info))
		return <p>{t("fileUnavailable")}</p>;
	return <Editor key={hold.held.data.info.email} held={hold.held} id={id} part={part} />;
}

// Resolve only this file through the account's existing read grant. Closing the browser or switching
// tabs keeps Google's editor mounted, but losing access unmounts it and clears the tab title.
function Editor({
	held,
	id,
	part,
}: {
	held: ThingViewProps<typeof AccountKind, readonly ["info"]>["held"];
	id: string;
	part: string;
}) {
	const { t } = useMessages(messages);
	const whole = useWholePlace();
	const listings = useListings(held);
	const file = listings.fileOf(unnamed(id, ""));
	const folder = file.mimeType === FOLDER;
	const [, setName] = usePageSlot(title, part);
	useEffect(() => {
		setName(folder ? undefined : file.title || undefined);
		return () => setName(undefined);
	}, [setName, file.title, folder]);
	useMention(folder ? undefined : file);
	return (
		<section className={css.shell} ref={whole}>
			<div className={css.file}>
				{folder ? (
					<p>{t("fileUnavailable")}</p>
				) : (
					<Viewer email={held.data.info.email} file={file} listings={listings} />
				)}
			</div>
		</section>
	);
}
