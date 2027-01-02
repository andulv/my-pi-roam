import { SmartphoneIcon } from "@earendil-works/elanor-icons-react/smartphone";
import { SortIcon } from "@earendil-works/elanor-icons-react/sort";
import { Button, IconButton } from "@earendil-works/elanor-react";
import { formatBytes } from "@earendil-works/pi-roam/v1";
import {
	ArrowBackIcon,
	ChevronRightIcon,
	DownloadIcon,
	DraftIcon,
	ErrorLine,
	FolderIcon,
	RowNote,
	useAction,
} from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import s from "./android.module.css";
import { icons, Pager } from "./browse.tsx";
import { type Client, useLoad } from "./client.ts";
import { type MediaKind, maxDownload } from "./contract.ts";

type Folder = { name: string; path: string; offset: number };
export function Files(client: Client) {
	const [stack, visit] = useState<Folder[]>([]);
	const [recent, sort] = useState(false);
	const folder = stack.at(-1);
	const enter = (path: string, name: string) => visit([...stack, { path, name, offset: 0 }]);
	const go = (offset: number) => {
		if (folder) visit([...stack.slice(0, -1), { ...folder, offset }]);
	};
	if (!folder) return <Drives {...client} enter={enter} />;
	return (
		<>
			<div className={s.folderBar}>
				<IconButton
					hierarchy="tertiary"
					title={`Back to ${stack.at(-2)?.name || "Storage"}`}
					aria-label={`Back to ${stack.at(-2)?.name || "Storage"}`}
					onClick={() => visit(stack.slice(0, -1))}
				>
					<ArrowBackIcon />
				</IconButton>
				<div>
					<h3>{folder.name}</h3>
					<small>{folder.path}</small>
				</div>
				<Button
					hierarchy="tertiary"
					onClick={() => {
						sort(!recent);
						go(0);
					}}
				>
					<SortIcon /> {recent ? "Newest" : "Name"}
				</Button>
			</div>
			<Directory
				{...client}
				key={JSON.stringify([folder, recent])}
				enter={enter}
				folder={folder}
				go={go}
				recent={recent}
			/>
		</>
	);
}
type Enter = { enter: (path: string, name: string) => void };
function Drives({ held, manage, enter }: Client & Enter) {
	const { data, pending, error } = useLoad(held, (ctx) => manage.volumes({}, ctx));
	return (
		<>
			<h3>Storage</h3>
			<ErrorLine text={error} />
			{pending && <RowNote>Looking for drives…</RowNote>}
			{data?.length === 0 && <RowNote>No shared storage. Allow Files in PlainApp.</RowNote>}
			<div className={s.drives}>
				{data?.map((v) => (
					<button
						className={s.drive}
						type="button"
						key={v.path}
						onClick={() => enter(v.path, v.name || v.driveType)}
					>
						<SmartphoneIcon size={30} />
						<span>
							{v.name || v.driveType}
							<small>{v.path}</small>
						</span>
						<ChevronRightIcon />
					</button>
				))}
			</div>
		</>
	);
}
export function Download({ held, manage, path, size }: Client & { path: string; size: number }) {
	const action = useAction(held);
	if (size > maxDownload)
		return (
			<small className={s.limit} title="Files over 12 MiB cannot be saved here">
				Over 12 MiB
			</small>
		);
	async function save() {
		const r = await action.run((ctx) => manage.download({ path }, ctx));
		if (r.kind !== "done") return;
		const url = URL.createObjectURL(new Blob([new Uint8Array(r.value)], { type: "application/octet-stream" }));
		const link = document.createElement("a");
		link.href = url;
		link.download = path.split("/").pop() || "download";
		link.click();
		setTimeout(() => URL.revokeObjectURL(url), 30000);
	}
	return (
		<div className={s.download}>
			<Button
				hierarchy="tertiary"
				aria-label={`Download ${path.split("/").pop()}`}
				disabled={action.pending}
				onClick={() => void save()}
			>
				<DownloadIcon />
				{action.pending ? "Saving…" : "Save"}
			</Button>
			<ErrorLine text={action.error} />
		</div>
	);
}
function Directory({
	held,
	manage,
	folder,
	enter,
	recent,
	go,
}: Client & Enter & { folder: Folder; recent: boolean; go: (n: number) => void }) {
	const { data, pending, error } = useLoad(held, (ctx) =>
		manage.files({ root: folder.path, offset: folder.offset, recent }, ctx),
	);
	return (
		<>
			<ErrorLine text={error} />
			{pending && <RowNote>Loading files…</RowNote>}
			{data?.length === 0 && <RowNote>Empty folder</RowNote>}
			<div>
				{data?.slice(0, 40).map((f) =>
					f.isDir ? (
						<button type="button" className={s.row} key={f.path} onClick={() => enter(f.path, f.name)}>
							<FolderIcon className={s.mark} />
							<span>{f.name}</span>
							<ChevronRightIcon />
						</button>
					) : (
						<div className={s.row} key={f.path}>
							<DraftIcon className={s.mark} />
							<span>
								{f.name}
								<small>
									{formatBytes(Number(f.size))} · {new Date(f.updatedAt).toLocaleDateString()}
								</small>
							</span>
							<Download held={held} manage={manage} path={f.path} size={Number(f.size)} />
						</div>
					),
				)}
			</div>
			{data && <Pager offset={folder.offset} size={40} more={data.length > 40} go={go} />}
		</>
	);
}
export function MediaList(client: Client & { kind: MediaKind }) {
	const [offset, go] = useState(0);
	return <MediaPage {...client} offset={offset} key={offset} go={go} />;
}
function MediaPage({
	held,
	manage,
	kind,
	offset,
	go,
}: Client & { kind: MediaKind; offset: number; go: (n: number) => void }) {
	const Icon = icons[kind];
	const { data, pending, error } = useLoad(held, (ctx) => manage.media({ kind, offset }, ctx));
	return (
		<>
			<RowNote>Recently updated</RowNote>
			<ErrorLine text={error} />
			{pending && <RowNote>Loading…</RowNote>}
			{data && (
				<>
					{!data.length && <RowNote>No items. Check access in PlainApp.</RowNote>}
					<div>
						{data.slice(0, 30).map((item) => (
							<div className={s.row} key={item.id}>
								<Icon className={s.mark} />
								<span>
									{item.title || item.path.split("/").pop()}
									<small>
										{formatBytes(Number(item.size))} · {new Date(item.updatedAt).toLocaleDateString()}
									</small>
									<small className={s.snippet} title={item.path}>
										{item.path}
									</small>
								</span>
								<Download held={held} manage={manage} path={item.path} size={Number(item.size)} />
							</div>
						))}
					</div>
					<Pager go={go} size={30} offset={offset} more={data.length > 30} />
				</>
			)}
		</>
	);
}
