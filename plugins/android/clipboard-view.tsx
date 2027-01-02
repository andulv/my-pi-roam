// Plain Desktop PClipboard and ClipboardItem, adapted to Elanor. See PLAIN-DESKTOP-LICENSE.md.
import { Button, TextArea } from "@earendil-works/elanor-react";
import { ErrorLine, RowNote, useAction } from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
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
		<section className={open ? s.history : undefined}>
			<div className={s.line}>
				<h3>Phone clipboard</h3>
				<div className={s.nav}>
					{open && (
						<Button hierarchy="tertiary" density="compact" onClick={refresh}>
							Refresh
						</Button>
					)}
					<Button
						hierarchy="secondary"
						density="compact"
						aria-expanded={open}
						onClick={() => {
							go(0);
							show(!open);
						}}
					>
						{open ? "Hide history" : "Show history"}
					</Button>
				</div>
			</div>
			<div className={s.search}>
				<TextArea
					rows={2}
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
				<Button hierarchy="secondary" disabled={action.pending || !text.trim()} onClick={() => void send()}>
					Send to phone
				</Button>
			</div>
			<ErrorLine text={action.error} />
			{sent && <output>Copied to phone</output>}
			{open && <History held={held} manage={manage} key={`${revision}:${offset}`} offset={offset} go={go} />}
		</section>
	);
}
function History({ held, manage, offset, go }: Client & { offset: number; go: (n: number) => void }) {
	const { data, pending, error } = useLoad(held, (ctx) => manage.clipboardHistory({ offset }, ctx));
	if (error)
		return (
			<>
				<ErrorLine text={error} />
				<RowNote>Check that PlainApp allows clipboard access on the phone.</RowNote>
			</>
		);
	if (!data) return pending ? <RowNote>Loading clipboard history…</RowNote> : null;
	return (
		<>
			<RowNote>
				{data.total
					? `Clipboard history · ${data.total.toLocaleString()}`
					: "PlainApp has no saved clipboard items."}
			</RowNote>
			{data.items.map((item) => (
				<Item key={item.id} item={item} />
			))}
			<Pager offset={offset} size={clipPageSize} more={offset + clipPageSize < data.total} go={go} />
		</>
	);
}
function Item({ item }: { item: Clip }) {
	const [expanded, toggle] = useState(false);
	const [notice, report] = useState("");
	const hidden = item.sensitive && !expanded;
	const long = item.text.length > 250;
	const when = new Date(/^\d+$/.test(item.createdAt) ? Number(item.createdAt) : item.createdAt);
	async function copy() {
		try {
			await navigator.clipboard.writeText(item.text);
			report("Copied here");
		} catch {
			report("Clipboard access blocked. Select the text and copy it manually.");
		}
	}
	return (
		<article className={s.clip}>
			<div className={s.line}>
				<small>{when.toLocaleString()}</small>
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
					<Button hierarchy="secondary" density="compact" onClick={() => void copy()}>
						Copy here
					</Button>
				</div>
			</div>
			{hidden ? (
				<RowNote>Sensitive clipboard item</RowNote>
			) : (
				<div dir="auto" className={long && !expanded ? s.previewClip : s.clipText}>
					{item.text}
				</div>
			)}
			{notice && <output>{notice}</output>}
		</article>
	);
}
