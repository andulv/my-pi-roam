import { ArrowBackIcon, DeleteIcon, DownloadIcon, EditIcon, PersonIcon } from "@earendil-works/pi-roam/v1/web";
import { type ReactNode, useEffect, useRef, useState } from "react";
import s from "./contacts.module.css";
import { type Card, display, type Fields, webLink } from "./model.ts";

export function Avatar({ fields: f }: { fields: Fields }) {
	const initials =
		[f.given, f.family]
			.filter(Boolean)
			.map((v) => Array.from(v.trim())[0])
			.join("") || Array.from(f.company)[0];
	return (
		<span className={s.avatar} aria-hidden="true">
			{initials?.toUpperCase() || <PersonIcon />}
		</span>
	);
}
function Datum({ label, value, href }: { label: string; value: string; href?: string | undefined }) {
	const [status, set] = useState("Copy");
	useEffect(() => {
		if (status === "Copy") return;
		const timer = setTimeout(() => set("Copy"), 1800);
		return () => clearTimeout(timer);
	}, [status]);
	if (!value) return null;
	return (
		<div className={s.datum}>
			<dt>{label}</dt>
			<dd>
				{href ? (
					<a href={href} target="_blank" rel="noreferrer">
						{value}
					</a>
				) : (
					value
				)}
			</dd>
			<button
				type="button"
				aria-label={`Copy ${label.toLowerCase()}`}
				onClick={async () => {
					try {
						await navigator.clipboard.writeText(value);
						set("Copied");
					} catch {
						set("Select to copy");
					}
				}}
			>
				{status}
			</button>
		</div>
	);
}
export function Detail({
	card,
	back,
	edit,
	star,
	remove,
	download,
	filter,
	cloud,
	busy,
}: {
	card: Card;
	back: () => void;
	edit?: () => void;
	star?: () => void;
	remove?: () => void;
	download: () => void;
	filter: (name: string) => void;
	cloud: string;
	busy: boolean;
}) {
	const f = card.fields;
	const [confirm, ask] = useState(false);
	const job = [f.title, f.company].filter(Boolean).join(" · ");
	return (
		<article
			className={s.detail}
			onKeyDown={(e) => {
				if (confirm && e.key === "Escape") {
					e.preventDefault();
					e.stopPropagation();
					ask(false);
				}
			}}
		>
			<div className={s.actions}>
				<button type="button" className={s.back} onClick={back}>
					<ArrowBackIcon />
					Contacts
				</button>
				<span className={s.spacer} />
				{star && (
					<button
						type="button"
						aria-pressed={card.favorite}
						aria-label="Favorite"
						title="Favorite (F)"
						disabled={busy}
						onClick={star}
					>
						<span className={s.star}>{card.favorite ? "★" : "☆"}</span>
					</button>
				)}
				<button type="button" aria-label="Export contact" title="Export contact as vCard" onClick={download}>
					<DownloadIcon />
				</button>
				{edit && (
					<button type="button" title="Edit (E)" disabled={busy} onClick={edit}>
						<EditIcon /> Edit
					</button>
				)}
				{remove && (
					<button
						type="button"
						aria-label="Delete contact"
						title="Delete contact"
						disabled={busy}
						onClick={() => ask(!confirm)}
					>
						<DeleteIcon />
					</button>
				)}
			</div>
			{confirm && (
				<div className={s.confirm} role="alert">
					Delete {display(f)} {cloud ? `from ${cloud} and this book` : "from this book"}? This cannot be undone
					here.
					<div className={s.actions}>
						<button type="button" disabled={busy} onClick={() => ask(false)}>
							Cancel
						</button>
						<button type="button" className={s.danger} disabled={busy} onClick={remove}>
							Delete permanently
						</button>
					</div>
				</div>
			)}
			<div className={s.identity}>
				<Avatar fields={f} />
				<div>
					<h2>{display(f)}</h2>
					{job && job !== display(f) && <span>{job}</span>}
				</div>
			</div>
			{!!card.groups.length && (
				<div className={s.tags}>
					{card.groups.map((g) => (
						<button type="button" key={g} onClick={() => filter(g)}>
							{g}
						</button>
					))}
				</div>
			)}
			<dl>
				{f.emails.map((v, i) => (
					<Datum
						key={`email-${i}-${v}`}
						label="Email"
						value={v}
						href={`mailto:${encodeURIComponent(v).replace(/%40/gi, "@")}`}
					/>
				))}
				{f.phones.map((v, i) => (
					<Datum key={`phone-${i}-${v}`} label="Phone" value={v} href={`tel:${v.replace(/[^+0-9*]/g, "")}`} />
				))}
				<Datum label="Website" value={f.website} href={webLink(f.website)} />
				<Datum label="Address" value={f.address} />
			</dl>
			{f.notes && (
				<section className={s.notes}>
					<small>Notes</small>
					{f.notes}
				</section>
			)}
		</article>
	);
}
function Repeated({
	label,
	values,
	update,
}: {
	label: "Email" | "Phone";
	values: string[];
	update: (values: string[]) => void;
}) {
	const container = useRef<HTMLDivElement>(null);
	const items = values.length ? values : [""];
	return (
		<div ref={container} className={s.repeated}>
			{items.map((value, i) => {
				const name = i ? `${label} ${i + 1}` : label;
				return (
					<label key={name}>
						{name}
						<span className={s.actions}>
							<input
								value={value}
								type={label === "Email" ? "email" : "tel"}
								maxLength={2048}
								aria-label={name}
								onChange={(e) => update(items.map((v, j) => (i === j ? e.target.value : v)))}
							/>
							{i > 0 && (
								<button
									type="button"
									aria-label={`Remove ${name}`}
									onClick={() => update(items.filter((_, j) => i !== j))}
								>
									−
								</button>
							)}
							{i === items.length - 1 && items.length < 100 && (
								<button
									type="button"
									aria-label={`Add ${label.toLowerCase()}`}
									onClick={() => {
										update([...items, ""]);
										requestAnimationFrame(() =>
											container.current?.querySelectorAll("input")[items.length]?.focus(),
										);
									}}
								>
									+
								</button>
							)}
						</span>
					</label>
				);
			})}
		</div>
	);
}
export type Edits = { fields: Fields; groups: string; favorite: boolean };
export function Editor({
	initial,
	edits,
	update,
	conflict,
	discardAndSync,
	cancel,
	busy,
	cloud,
	onSave,
}: {
	initial: Card;
	edits: Edits;
	update: (edits: Edits) => void;
	conflict: boolean;
	discardAndSync?: () => void;
	cancel: () => void;
	busy: boolean;
	cloud: string;
	onSave: (card: Card) => void;
}) {
	const { fields: f, groups, favorite } = edits;
	const set = (fields: Fields) => update({ ...edits, fields });
	const first = useRef<HTMLInputElement>(null);
	const [discard, ask] = useState(false);
	function submit(copy: boolean) {
		onSave({
			...initial,
			...(copy && { id: "", revision: "" }),
			fields: { ...f, emails: f.emails.filter((v) => v.trim()), phones: f.phones.filter((v) => v.trim()) },
			favorite,
			groups: [
				...new Set(
					groups
						.split(",")
						.map((v) => v.trim())
						.filter(Boolean),
				),
			],
		});
	}
	const dirty =
		JSON.stringify(initial.fields) !== JSON.stringify(f) ||
		initial.favorite !== favorite ||
		groups !== initial.groups.join(", ");
	function leave() {
		if (dirty) ask(true);
		else cancel();
	}
	useEffect(() => first.current?.focus(), []);
	const field = (key: "given" | "family" | "company" | "title" | "website", label: ReactNode) => (
		<label>
			{label}
			<input
				ref={key === "given" ? first : undefined}
				name={key}
				value={f[key]}
				maxLength={2048}
				onChange={(e) => set({ ...f, [key]: e.target.value })}
			/>
		</label>
	);
	return (
		<form
			className={s.editor}
			autoComplete="off"
			onSubmit={(e) => {
				e.preventDefault();
				if (busy || conflict) return;
				submit(false);
			}}
			onKeyDown={(e) => {
				if (e.key === "Escape" && !busy && !e.nativeEvent.isComposing) {
					e.preventDefault();
					e.stopPropagation();
					if (discard) ask(false);
					else leave();
				}
				if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
					e.preventDefault();
					e.currentTarget.requestSubmit();
				}
			}}
		>
			<fieldset disabled={busy}>
				<div className={s.actions}>
					<strong>{initial.id ? "Edit contact" : "New contact"}</strong>
					<span className={s.spacer} />
					<button type="button" onClick={leave}>
						Cancel
					</button>
					{!conflict && (
						<button className={s.primary} type="submit" title="Save (Ctrl/⌘ Enter)">
							Save
						</button>
					)}
				</div>
				{conflict && (
					<div className={s.confirm} role="alert">
						The original has changed. You can save these fields as a separate contact without overwriting it.
						<div className={s.actions}>
							{discardAndSync && (
								<button type="button" onClick={discardAndSync}>
									Discard edits and sync
								</button>
							)}
							<button className={s.primary} data-save-copy="" type="button" onClick={() => submit(true)}>
								Save as new contact
							</button>
						</div>
					</div>
				)}
				{discard && (
					<div className={s.confirm} role="alert">
						Discard unsaved changes?
						<div className={s.actions}>
							<button type="button" onClick={() => ask(false)}>
								Keep editing
							</button>
							<button type="button" onClick={cancel} className={s.danger}>
								Discard
							</button>
						</div>
					</div>
				)}
				{cloud && <small>Saves directly to {cloud}. Groups and favorites stay in this book.</small>}
				<div className={s.pair}>
					{field("given", "First name")}
					{field("family", "Last name")}
				</div>
				<Repeated label="Email" values={f.emails} update={(emails) => set({ ...f, emails })} />
				<Repeated label="Phone" values={f.phones} update={(phones) => set({ ...f, phones })} />
				<div className={s.pair}>
					{field("company", "Company")}
					{field("title", "Job title")}
				</div>
				{field("website", "Website")}
				<label>
					Address
					<textarea
						rows={2}
						maxLength={8192}
						value={f.address}
						onChange={(e) => set({ ...f, address: e.target.value })}
					/>
				</label>
				<label>
					Groups
					<input
						value={groups}
						placeholder="Family, Work"
						onChange={(e) => update({ ...edits, groups: e.target.value })}
					/>
				</label>
				<label className={s.check}>
					<input
						type="checkbox"
						checked={favorite}
						onChange={(e) => update({ ...edits, favorite: e.target.checked })}
					/>{" "}
					Favorite
				</label>
				<label>
					Notes
					<textarea
						rows={4}
						maxLength={32768}
						value={f.notes}
						onChange={(e) => set({ ...f, notes: e.target.value })}
					/>
				</label>
			</fieldset>
		</form>
	);
}
