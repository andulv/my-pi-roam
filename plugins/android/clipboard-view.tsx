// Plain Desktop PClipboard and ClipboardItem, adapted to Elanor. See PLAIN-DESKTOP-LICENSE.md.

import { ContentCopyIcon } from "@earendil-works/elanor-icons-react/content-copy";
import { ContentPasteIcon } from "@earendil-works/elanor-icons-react/content-paste";
import { HistoryIcon } from "@earendil-works/elanor-icons-react/history";
import { LockIcon } from "@earendil-works/elanor-icons-react/lock";
import { Button, IconButton, TextArea } from "@earendil-works/elanor-react";
import { CheckIcon, ErrorLine, RefreshIcon, RowNote, useAction } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useState } from "react";
import s from "./android.module.css";
import { type Client, useLoad } from "./client.ts";
import { type Clip, clipPageSize } from "./contract.ts";
import { Pager } from "./files-view.tsx";

export function PhoneClipboard({ held, manage }: Client) {
	const [text, edit] = useState("");
	const [sent, report] = useState(false);
	const [open, show] = useState(false);
	const [offset, go] = useState(0);
	const [revision, bump] = useState(0);
	const action = useAction(held);
	function refresh() {
		go(0);
		bump((n) => n + 1);
	}
	async function send() {
		const r = await action.run((ctx) => manage.clipboard({ text }, ctx));
		if (r.kind === "done") {
			edit("");
			report(true);
			refresh();
		}
	}
	return (
		<>
			<section className={s.clipboard}>
				<div className={s.toolHeading}>
					<h3>
						<ContentPasteIcon />
						Phone clipboard
					</h3>
					<Button
						hierarchy="tertiary"
						density="compact"
						aria-expanded={open}
						onClick={() => {
							go(0);
							show(!open);
						}}
					>
						<HistoryIcon size={17} />
						{open ? "Hide history" : "Show history"}
					</Button>
				</div>
				<div className={s.search}>
					<TextArea
						rows={1}
						placeholder="Text to send"
						aria-label="Text to send to phone clipboard"
						maxLength={8192}
						value={text}
						disabled={action.pending}
						onValueChange={(v) => {
							edit(v);
							report(false);
						}}
					/>
					<Button disabled={action.pending || !text.trim()} onClick={() => void send()}>
						Send to phone
					</Button>
				</div>
				<ErrorLine text={action.error} />
				{sent && <output>Copied to phone</output>}
			</section>
			{open && (
				<History
					held={held}
					manage={manage}
					key={`${revision}:${offset}`}
					offset={offset}
					go={go}
					refresh={refresh}
				/>
			)}
		</>
	);
}
function History({
	held,
	manage,
	offset,
	go,
	refresh,
}: Client & { offset: number; go: (n: number) => void; refresh: () => void }) {
	const { data, pending, error } = useLoad(held, (ctx) => manage.clipboardHistory({ offset }, ctx));
	const [copied, mark] = useState<string>();
	useEffect(() => {
		if (!copied) return;
		const timer = setTimeout(() => mark(undefined), 2000);
		return () => clearTimeout(timer);
	}, [copied]);
	return (
		<section className={s.history}>
			<div className={s.line}>
				<h3>Clipboard history {data && <span>{data.total.toLocaleString()}</span>}</h3>
				<IconButton
					hierarchy="tertiary"
					aria-label="Refresh clipboard history"
					title="Refresh clipboard history"
					disabled={pending}
					onClick={refresh}
				>
					<RefreshIcon />
				</IconButton>
			</div>
			{error && (
				<>
					<ErrorLine text={error} />
					<RowNote>Check that PlainApp allows clipboard access on the phone.</RowNote>
				</>
			)}
			{pending && <RowNote>Loading clipboard history…</RowNote>}
			{data && (
				<>
					{!data.total && <RowNote>PlainApp has no saved clipboard items.</RowNote>}
					{data.items.map((item) => (
						<Item key={item.id} item={item} copied={copied === item.id} mark={mark} />
					))}
					<Pager offset={offset} size={clipPageSize} more={offset + clipPageSize < data.total} go={go} />
				</>
			)}
		</section>
	);
}
function Item({ item, copied, mark }: { item: Clip; copied: boolean; mark: (id: string) => void }) {
	const [expanded, toggle] = useState(false);
	const [blocked, report] = useState(false);
	const hidden = item.sensitive && !expanded;
	const long = item.text.length > 250;
	const when = new Date(/^\d+$/.test(item.createdAt) ? Number(item.createdAt) : item.createdAt);
	async function copy() {
		try {
			await navigator.clipboard.writeText(item.text);
			mark(item.id);
			report(false);
		} catch {
			report(true);
		}
	}
	return (
		<article className={s.clip}>
			<div>
				<time title={when.toLocaleString()}>
					{when.toLocaleString(undefined, {
						month: "short",
						day: "numeric",
						year: when.getFullYear() !== new Date().getFullYear() ? "numeric" : undefined,
						hour: "numeric",
						minute: "2-digit",
					})}
				</time>
				{hidden ? (
					<span className={s.sensitive}>
						<LockIcon size={16} /> Sensitive clipboard item
					</span>
				) : (
					<div dir="auto" className={long && !expanded ? s.previewClip : s.clipText}>
						{item.text}
					</div>
				)}
				{blocked && <RowNote>Clipboard access blocked. Select the text and copy it manually.</RowNote>}
			</div>
			<div className={s.nav}>
				{(item.sensitive || long) && (
					<Button
						density="compact"
						hierarchy="tertiary"
						aria-expanded={expanded}
						onClick={() => toggle(!expanded)}
					>
						{item.sensitive ? (hidden ? "Reveal" : "Hide") : expanded ? "Show less" : "Show more"}
					</Button>
				)}
				<Button hierarchy="tertiary" density="compact" onClick={() => void copy()} aria-live="polite">
					{copied ? (
						<>
							<CheckIcon size={17} /> Copied
						</>
					) : (
						<>
							<ContentCopyIcon size={17} /> Copy here
						</>
					)}
				</Button>
			</div>
		</article>
	);
}
