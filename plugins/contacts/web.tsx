import { type Context, defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import {
	AddIcon,
	CloseIcon,
	GroupIcon,
	KeyboardIcon,
	plugin,
	RefreshIcon,
	SearchIcon,
	SettingsIcon,
	type ThingViewProps,
	thingPage,
	useAction,
	usePageSlot,
} from "@earendil-works/pi-roam/v1/web";
import { type KeyboardEvent, useEffect, useRef, useState } from "react";
import s from "./contacts.module.css";
import { Book, Contacts, maxFile, type Page, pageSize, type Query } from "./contract.ts";
import { Avatar, Detail, Editor, type Edits } from "./details.tsx";
import { Make } from "./make.tsx";
import { messages } from "./messages.ts";
import { blank, type Card, display } from "./model.ts";
import { AccountSettings, providerName, Settings } from "./settings.tsx";

export default defineFacet((_host, self) => {
	thingPage(self, Book, {
		title: messages.message("title"),
		icon: GroupIcon,
		make: { component: Make },
		settings: { component: AccountSettings, read: ["revision"] },
		views: [
			{
				id: Contacts,
				title: messages.message("view"),
				area: "main",
				component: AddressBook,
				read: ["revision", "name"],
				keepMounted: true,
			},
		],
	});
	self.contribute(Translations, messages.translations);
});
export type Props = ThingViewProps<typeof Book, ["revision", "name"]>;
function AddressBook(props: Props) {
	const scope = JSON.stringify([props.workspace, props.thing]);
	return <Client key={scope} {...props} scope={scope} />;
}
const all: Query = { filter: "all", group: "", sort: "given", query: "", offset: 0 };
// Keep the query and selection in page memory. Only unfinished edits keep a copy of the card.
const contacts = plugin("catherder.contacts");
const querySlot = contacts.pageSlot<Query>("query", { initial: all });
const selectedSlot = contacts.pageSlot<string>("selected", { initial: "" });
const openSlot = contacts.pageSlot<boolean>("open", { initial: false });
type Draft = { card: Card; edits: Edits; conflict?: boolean; saving?: boolean };
const draftSlot = contacts.pageSlot<Draft | undefined>("draft", { initial: undefined });
type Change = (ctx: Context) => Promise<{ error: string; id: string; count: number; conflict?: boolean }>;
function editable({ readOnly: _readOnly, ...card }: Card) {
	return card;
}
const shortcuts = [
	["/", "Search"],
	["↑ ↓ · J K", "Browse"],
	["Enter", "Open"],
	["N", "New", "book"],
	["E", "Edit", "card"],
	["F", "Favorite", "card"],
	["⌘ / Ctrl + Enter", "Save", "book"],
	["Esc", "Back / cancel"],
	["?", "Shortcuts"],
];
function Client({ held, thing, scope }: Props & { scope: string }) {
	const { read, manage } = held.can;
	const [query, setQuery] = usePageSlot(querySlot, scope);
	const [page, show] = useState<Page>();
	const account = `${scope}:${page?.source}`;
	const [id, select] = usePageSlot(selectedSlot, account);
	const [open, detail] = usePageSlot(openSlot, account);
	const [copy, write] = usePageSlot(draftSlot, account);
	const draft = held.can.edit ? copy : undefined;
	const [settings, configure] = useState(false);
	const [help, toggle] = useState(false);
	const [error, fail] = useState("");
	const [message, note] = useState("");
	const [file, stage] = useState<File>();
	const shell = useRef<HTMLElement>(null);
	const keyboardPage = useRef<"first" | "last">(null);
	const input = useRef<HTMLInputElement>(null);
	const search = useRef<HTMLInputElement>(null);
	const selected = useRef<HTMLButtonElement>(null);
	const { overlap } = useAction(held);
	const { run, pending: working } = useAction(held);
	const pending = working || !!draft?.saving;
	const revision = held.data.revision;
	const [retry, reload] = useState(0);
	const [loadError, unavailable] = useState("");
	// biome-ignore lint/correctness/useExhaustiveDependencies: local writes, remote writes and Retry all invalidate the same query.
	useEffect(() => {
		if (!read) return;
		let live = true;
		const timer = setTimeout(
			() => {
				void overlap((ctx) => read.list(query, ctx)).then((r) => {
					if (!live) return;
					unavailable(r.kind === "failed" ? r.error : "");
					if (r.kind === "done") {
						show(r.value);
						const edge = keyboardPage.current;
						if (edge) {
							keyboardPage.current = null;
							select(r.value.cards.at(edge === "last" ? -1 : 0)?.id ?? "");
							requestAnimationFrame(() => selected.current?.focus());
						}
					}
				});
			},
			query.query ? 100 : 0,
		);
		return () => {
			live = false;
			clearTimeout(timer);
		};
	}, [read, query, revision, retry, overlap]);
	const card = page?.cards.find((c) => c.id === id) ?? page?.cards[0];
	const activeId = card?.id;
	useEffect(() => {
		if (activeId && !draft) selected.current?.scrollIntoView?.({ block: "nearest" });
	}, [activeId, draft]);
	useEffect(() => {
		if (
			page &&
			!draft &&
			!file &&
			!settings &&
			document.activeElement === document.body &&
			shell.current?.offsetWidth
		) {
			if (selected.current?.offsetWidth) selected.current.focus({ preventScroll: true });
			else shell.current.focus({ preventScroll: true });
		}
	}, [page, draft, file, settings]);
	if (!read) return <p>Read access is required.</p>;
	if (!page)
		return (
			<div className={s.shell}>
				{loadError ? (
					<div role="alert">
						{loadError}{" "}
						<button type="button" onClick={() => reload(retry + 1)}>
							Retry
						</button>
					</div>
				) : (
					<small>Loading contacts…</small>
				)}
			</div>
		);
	const { source, offset, matches, total, provider, cards } = page;
	const cloud = providerName(page);
	const edit = page.readOnly ? undefined : held.can.edit;
	const dav = { run, done: reset };
	const blocked = pending || !!draft || !!file;
	const change = async (call: Change, done?: (id: string, count: number) => void) => {
		fail("");
		note("");
		const result = await run((ctx) => {
			// A remount gets a fresh useAction, but must not submit this draft twice.
			if (draft) write({ ...draft, saving: true });
			return call(ctx);
		});
		if (result.kind === "busy") return;
		if (result.kind === "failed" || result.value.error) {
			if (draft) {
				const conflict = result.kind === "done" && result.value.conflict && draft.card.id && provider === "carddav";
				write(conflict ? { ...draft, conflict: true } : draft);
			}
			return fail(result.kind === "failed" ? result.error : result.value.error);
		}
		done?.(result.value.id, result.value.count);
	};
	function clear() {
		fail("");
		note("");
		toggle(false);
	}
	function browse(q: Partial<Query>) {
		clear();
		select("");
		detail(false);
		const { anchor: _anchor, ...current } = query;
		setQuery({ ...current, offset: 0, ...q });
	}
	function reset() {
		configure(false);
		browse({ ...all, sort: query.sort });
	}
	function begin(c?: Card) {
		if (!edit || blocked || c?.readOnly) return;
		clear();
		const next = c ?? blank();
		if (!c && query.filter === "group") next.groups = [query.group];
		if (!c && query.filter === "favorites") next.favorite = true;
		write({ card: next, edits: { fields: next.fields, groups: next.groups.join(", "), favorite: next.favorite } });
	}
	function back() {
		detail(false);
		clear();
		requestAnimationFrame(() => selected.current?.focus());
	}
	function cancel() {
		write(undefined);
		clear();
		requestAnimationFrame(() => selected.current?.focus());
	}
	function star() {
		if (edit && card && !card.readOnly && !blocked)
			void change((ctx) => edit.save({ source, card: { ...editable(card), favorite: !card.favorite } }, ctx));
	}
	async function download(key: string) {
		const result = await overlap((ctx) => read!.exportCards({ id: key }, ctx));
		if (result.kind === "failed") return fail(result.error);
		if (result.value.error) return fail(result.value.error);
		const link = document.createElement("a");
		link.download = key ? "contact.vcf" : "contacts.vcf";
		link.href = URL.createObjectURL(new Blob([result.value.content], { type: "text/vcard;charset=utf-8" }));
		link.click();
		setTimeout(() => URL.revokeObjectURL(link.href), 30000);
	}
	function keys(e: KeyboardEvent) {
		if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || pending || e.nativeEvent.isComposing) return;
		const k = e.key;
		if (k === "Escape") {
			e.preventDefault();
			e.stopPropagation();
			if (file) stage(undefined);
			else if (help) toggle(false);
			else if (draft) cancel();
			else if (settings) configure(false);
			else if (e.target === search.current && query.query) browse({ query: "" });
			else back();
			return;
		}
		if (draft || settings || file || e.target instanceof HTMLSelectElement || e.target instanceof HTMLTextAreaElement)
			return;
		const searching = e.target === search.current;
		if (searching && !["ArrowDown", "ArrowUp", "Enter"].includes(k)) return;
		if (k === "/") {
			search.current?.focus();
			search.current?.select();
		} else if (k === "?") toggle(!help);
		else if (k === "n") begin();
		else if (k === "e" && card) begin(card);
		else if (k === "f") star();
		else if (k === "Enter" && searching && card) {
			select(card.id);
			detail(true);
			selected.current?.focus();
		} else if (["j", "k", "ArrowDown", "ArrowUp", "Home", "End"].includes(k)) {
			const delta = k === "j" || k === "ArrowDown" ? 1 : -1;
			const index =
				searching || k === "Home"
					? 0
					: k === "End"
						? cards.length - 1
						: cards.findIndex((c) => c.id === activeId) + delta;
			const next = cards[index];
			if (next) {
				select(next.id);
				requestAnimationFrame(() => selected.current?.focus());
			} else if (index === cards.length && offset + cards.length < matches) {
				keyboardPage.current = "first";
				browse({ offset: offset + pageSize });
			} else if (index < 0 && offset) {
				keyboardPage.current = "last";
				browse({ offset: offset - pageSize });
			}
		} else return;
		e.preventDefault();
		e.stopPropagation();
	}
	const filter = query.filter === "group" ? `group:${query.group}` : query.filter;
	const upload = () => input.current?.click();
	return (
		<section ref={shell} tabIndex={-1} className={s.shell} aria-label="Address book" onKeyDown={keys}>
			<input
				ref={input}
				type="file"
				hidden
				accept=".vcf,text/vcard"
				onChange={(e) => {
					const chosen = e.target.files?.[0];
					e.target.value = "";
					clear();
					if (chosen && chosen.size > maxFile) fail("Choose a vCard file up to 4 MiB.");
					else stage(chosen);
				}}
			/>
			{!settings && (
				<header className={s.bar}>
					<div
						className={s.source}
						title={[page.email, page.bookName].filter(Boolean).join(" · ") || "Stored on this Pi"}
					>
						<strong>{held.data.name || page.bookName || page.email || "Contacts"}</strong>
						<small>
							{cloud || "Local"}
							{page.readOnly && " · Read-only"} · {total} {total === 1 ? "contact" : "contacts"}
						</small>
					</div>
					{!!cloud && manage && (
						<button
							type="button"
							disabled={blocked}
							aria-label="Sync contacts"
							title={`Sync contacts · Last synced ${new Date(page.synced).toLocaleString()}`}
							onClick={() =>
								change(
									(ctx) => manage.refresh({ source }, ctx),
									(_, n) => note(`Synced ${n} contacts`),
								)
							}
						>
							<RefreshIcon />
						</button>
					)}
					<label className={s.search}>
						<SearchIcon />
						<input
							ref={search}
							type="search"
							value={query.query}
							maxLength={256}
							placeholder="Search contacts    /"
							aria-label="Search contacts"
							disabled={blocked}
							onChange={(e) => browse({ query: e.target.value })}
						/>
					</label>
					{edit && (
						<button
							className={s.primary}
							type="button"
							disabled={blocked}
							title="New contact (N)"
							aria-label="New contact"
							onClick={() => begin()}
						>
							<AddIcon />
							<span>New</span>
						</button>
					)}
					<button
						type="button"
						className={s.helpButton}
						aria-pressed={help}
						title="Keyboard shortcuts (?)"
						aria-label="Keyboard shortcuts"
						onClick={() => toggle(!help)}
					>
						<KeyboardIcon />
					</button>
					<button
						type="button"
						disabled={blocked}
						aria-label="Settings"
						title="Address book settings"
						onClick={() => {
							clear();
							configure(true);
						}}
					>
						<SettingsIcon />
					</button>
				</header>
			)}
			{help && (
				<div className={s.shortcuts}>
					{shortcuts
						.filter(([, , scope]) => !scope || (edit && (scope === "book" || (card && !card.readOnly))))
						.map(([k, label]) => (
							<span key={k}>
								<kbd>{k}</kbd> {label}
							</span>
						))}
				</div>
			)}
			{(error || message || loadError || pending) && (
				<div role={error || loadError ? "alert" : "status"} className={s.notice}>
					{error || loadError || (pending ? "Working…" : message)}
					{loadError ? (
						<button type="button" onClick={() => reload(retry + 1)}>
							Retry
						</button>
					) : (
						!pending && (
							<button type="button" aria-label="Dismiss" onClick={clear}>
								<CloseIcon />
							</button>
						)
					)}
				</div>
			)}
			{file && edit ? (
				<div className={s.confirm}>
					Import {file.name} into this local address book? Entries are added, not merged. Unsupported fields and
					photos are omitted.
					<div className={s.actions}>
						<button type="button" disabled={pending} onClick={() => stage(undefined)}>
							Cancel
						</button>
						<button
							type="button"
							disabled={pending}
							onClick={() =>
								change(
									async (ctx) => edit.importCards({ source, content: await file.text() }, ctx),
									(_, n) => {
										reset();
										stage(undefined);
										note(`Imported ${n} contacts`);
									},
								)
							}
						>
							Import contacts
						</button>
					</div>
				</div>
			) : settings ? (
				<Settings
					key={source}
					{...{ held, thing, page, upload, clear, dav }}
					busy={pending}
					close={() => {
						clear();
						configure(false);
					}}
					download={() => download("")}
					convert={() => manage && change((ctx) => manage.convertLocal({ source }, ctx), reset)}
					finish={(attempt) => manage && change((ctx) => manage.finishSignIn({ source, attempt }, ctx), reset)}
				/>
			) : (
				<div className={s.split} data-open={!!draft || (open && activeId === id)}>
					<div className={s.left} inert={!!draft}>
						<div className={s.filters}>
							<select
								aria-label="Filter contacts"
								value={filter}
								onChange={(e) => {
									const value = e.target.value;
									browse(
										value.startsWith("group:")
											? { filter: "group", group: value.slice(6) }
											: { filter: value as Query["filter"], group: "" },
									);
								}}
							>
								<option value="all">All contacts</option>
								<option value="favorites">Favorites</option>
								<option value="duplicates">Shared email</option>
								{query.filter === "group" && !page.groups.includes(query.group) && (
									<option value={filter}>{query.group}</option>
								)}
								{page.groups.length > 0 && (
									<optgroup label="Groups">
										{page.groups.map((g) => (
											<option key={g} value={`group:${g}`}>
												{g}
											</option>
										))}
									</optgroup>
								)}
							</select>
							<select
								aria-label="Sort by"
								value={query.sort}
								onChange={(e) => browse({ sort: e.target.value as Query["sort"] })}
							>
								<option value="given">First name</option>
								<option value="family">Last name</option>
								<option value="company">Company</option>
							</select>
						</div>
						<div className={s.rows}>
							{cards.map((c) => (
								<button
									type="button"
									key={c.id}
									ref={activeId === c.id ? selected : null}
									aria-pressed={activeId === c.id}
									tabIndex={activeId === c.id ? 0 : -1}
									onClick={() => {
										select(c.id);
										detail(true);
										clear();
									}}
								>
									<Avatar fields={c.fields} />
									<span className={s.rowText}>
										<strong>{display(c.fields)}</strong>
										<small>
											{(query.sort === "company" ? c.fields.company : "") ||
												c.fields.emails[0] ||
												c.fields.company ||
												c.fields.phones[0] ||
												c.fields.title}
										</small>
									</span>
									{c.favorite && (
										<span className={s.star} title="Favorite">
											★
										</span>
									)}
								</button>
							))}
							{!matches && (
								<div className={s.empty}>
									<strong>{total ? "No matching contacts" : "No contacts yet"}</strong>
									{total ? (
										<button type="button" onClick={reset}>
											Clear filters
										</button>
									) : (
										edit &&
										!cloud && (
											<button type="button" onClick={upload}>
												Import vCard…
											</button>
										)
									)}
								</div>
							)}
						</div>
						<div className={s.pager}>
							<small>{matches ? `${offset + 1}–${offset + cards.length} of ${matches}` : "0 contacts"}</small>
							<span className={s.spacer} />
							{matches > pageSize && (
								<>
									<button
										type="button"
										disabled={!offset}
										onClick={() => browse({ offset: offset - pageSize })}
									>
										Previous
									</button>
									<button
										type="button"
										disabled={offset + pageSize >= matches}
										onClick={() => browse({ offset: offset + pageSize })}
									>
										Next
									</button>
								</>
							)}
						</div>
					</div>
					<div className={s.right} key={draft ? "editor" : activeId}>
						{draft ? (
							<Editor
								initial={draft.card}
								edits={draft.edits}
								update={(edits) => write({ ...draft, edits })}
								cancel={cancel}
								busy={pending}
								cloud={cloud}
								conflict={!!draft.conflict}
								{...(manage &&
									draft.conflict && {
										discardAndSync: () => void change((ctx) => manage.refresh({ source }, ctx), cancel),
									})}
								onSave={(c) => {
									if (!edit || cards.some((item) => item.id === c.id && item.readOnly))
										return fail("This contact is now read-only.");
									void change(
										(ctx) => edit.save({ source, card: editable(c) }, ctx),
										(saved) => {
											write(undefined);
											setQuery({ ...(c.id ? query : all), sort: query.sort, anchor: saved });
											select(saved);
											detail(true);
										},
									);
								}}
							/>
						) : card ? (
							<>
								{(page.readOnly || card.readOnly) && (
									<div className={s.notice}>
										{page.readOnly ? "Read-only address book" : "Read-only contact"}
									</div>
								)}
								<Detail
									key={card.revision}
									{...{ card, cloud, back }}
									busy={pending}
									filter={(group) => browse({ filter: "group", group, query: "" })}
									download={() => download(card.id)}
									{...(edit && !card.readOnly
										? {
												edit: () => begin(card),
												star,
												remove: () =>
													change(
														(ctx) => edit.remove({ source, id: card.id, revision: card.revision }, ctx),
														back,
													),
											}
										: {})}
								/>
							</>
						) : (
							<div className={s.empty}>
								<GroupIcon />
								{!total && edit ? (
									<button type="button" onClick={() => begin()}>
										Create the first contact
									</button>
								) : (
									<small>Choose a contact to view details</small>
								)}
							</div>
						)}
					</div>
				</div>
			)}
		</section>
	);
}
