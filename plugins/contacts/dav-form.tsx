import type { AttemptId } from "@earendil-works/pi-roam/v1/auth";
import { type Action, type PlainAccess, useAction } from "@earendil-works/pi-roam/v1/web";
import { useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import s from "./contacts.module.css";
import type { BookDraft, DavBook } from "./contract.ts";
import { type Preset, presets, presetUrl } from "./dav-presets.ts";
import type { Props } from "./web.tsx";

export type DavAction = { run: Action["run"]; done: () => void };
type Existing = DavAction & { source: string; manage: NonNullable<Props["held"]["can"]["manage"]> };
type New = {
	draft: PlainAccess<typeof BookDraft>;
	run: Action["run"];
	blocked: boolean;
	testing: boolean;
	picked: (choice?: { attempt: AttemptId; book: string }) => void;
};

function Password({ tested = false, reset }: { tested?: boolean; reset: () => void }) {
	return (
		<label>
			Password
			<input
				name="password"
				type="password"
				autoComplete="off"
				required={!tested}
				placeholder={tested ? "Tested" : ""}
				maxLength={1024}
				onChange={reset}
			/>
		</label>
	);
}

export function UpdatePassword({ manage, source, run, done }: Existing) {
	const [problem, fail] = useState("");
	return (
		<form
			className={s.dav}
			method="post"
			autoComplete="off"
			onSubmit={async (e) => {
				e.preventDefault();
				const field = e.currentTarget.elements.namedItem("password") as HTMLInputElement;
				const password = field.value;
				field.value = "";
				const result = await run((ctx) => manage.updatePassword({ source, password }, ctx));
				if (result.kind === "busy") return;
				if (result.kind === "done" && !result.value.error) return done();
				fail(result.kind === "done" ? result.value.error : "Could not update credentials.");
			}}
		>
			<Password reset={() => fail("")} />
			{problem && (
				<div role="alert" className={s.notice}>
					{problem}
				</div>
			)}
			<button type="submit">Save credentials</button>
		</form>
	);
}

// Keep Test connection and discovery feedback above the fixed Make button, including on short screens.
function reveal(node: HTMLElement | null) {
	node?.scrollIntoView({ block: "nearest" });
}

export function DavForm(props: Existing | New) {
	const { run } = props;
	const making = "draft" in props;
	const blocked = making && props.blocked;
	const { overlap } = useAction(making ? props.draft : undefined);
	const staged = useRef<AttemptId | undefined>(undefined);
	const [preset, choose] = useState<Preset | "">("");
	const [server, setAddress] = useState("");
	const [books, list] = useState<DavBook[]>([]);
	const [id, select] = useState("");
	const [problem, fail] = useState("");
	const book = books.find((b) => b.id === id);

	function forget() {
		const attempt = staged.current;
		staged.current = undefined;
		if (making && attempt) void overlap((ctx) => props.draft.forget({ attempt }, ctx));
	}
	// Closing the sheet or switching source abandons the test. Once Make owns it, leave it to the server.
	const abandon = useEffectEvent(() => {
		if (!blocked) forget();
	});
	useLayoutEffect(() => () => abandon(), []);

	function reset() {
		forget();
		if (making) props.picked();
		list([]);
		select("");
		fail("");
	}
	// If Make returns to this form after a refusal, the server may have consumed its single-use attempt.
	const retry = useEffectEvent(() => {
		if (staged.current) reset();
	});
	useLayoutEffect(() => {
		if (!blocked) retry();
	}, [blocked]);

	function pick(book: string) {
		select(book);
		const attempt = staged.current;
		if (making) props.picked(attempt && book ? { attempt, book } : undefined);
	}
	return (
		<form
			className={s.dav}
			method="post"
			autoComplete="off"
			onSubmit={async (e) => {
				e.preventDefault();
				if (making && books.length) return;
				const inputs = e.currentTarget.elements;
				const user = (inputs.namedItem("user") as HTMLInputElement).value.trim();
				const field = inputs.namedItem("password") as HTMLInputElement;
				const login = { user, password: field.value, dav: { server: presetUrl(preset, server) } };
				fail("");
				if (!making && books.length) {
					if (!book) return;
					field.value = "";
					const result = await run((ctx) =>
						props.manage.connectCardDav({ ...login, source: props.source, book: book.id }, ctx),
					);
					if (result.kind === "busy") return;
					reset();
					if (result.kind === "done" && !result.value.error) return props.done();
					fail(result.kind === "done" ? result.value.error : "Could not connect the address book.");
					return;
				}
				// A draft retains only the opaque attempt. Existing books use the masked field again to save.
				const result = await run<{ books: DavBook[]; error: string; attempt?: AttemptId }>((ctx) =>
					making
						? props.draft.testCardDav(login, ctx)
						: props.manage.testCardDav({ ...login, source: props.source }, ctx),
				);
				if (result.kind === "busy") return;
				if (making) {
					field.value = "";
					staged.current = result.kind === "done" ? result.value.attempt : undefined;
				}
				if (!field.isConnected) return forget();
				if (
					result.kind === "done" &&
					!result.value.error &&
					result.value.books.length &&
					(!making || staged.current)
				) {
					const found = result.value.books;
					list(found);
					pick(found.length === 1 ? found[0]!.id : "");
				} else {
					field.value = "";
					reset();
					fail(
						result.kind === "done"
							? result.value.error || "No address books found."
							: "Could not test the connection.",
					);
				}
			}}
		>
			<label>
				Preset (optional)
				<select
					name="preset"
					value={preset}
					onChange={(e) => {
						const next = e.target.value as Preset | "";
						choose(next);
						setAddress(next ? presets[next].server : "");
						reset();
					}}
				>
					<option value="">Choose a preset…</option>
					{Object.entries(presets).map(([id, p]) => (
						<option key={id} value={id}>
							{p.name}
						</option>
					))}
				</select>
			</label>
			<label>
				Server URL
				<input
					name="server"
					type="url"
					dir="ltr"
					value={server}
					placeholder="https://dav.example.org/"
					autoComplete="off"
					autoCapitalize="none"
					spellCheck={false}
					required
					pattern="https://.+"
					title="Use a public HTTPS URL."
					maxLength={2048}
					onChange={(e) => {
						setAddress(e.target.value);
						if (preset && presets[preset].server) choose("");
						reset();
					}}
				/>
				<small>{preset ? presets[preset].hint : "Use the public HTTPS address from your CardDAV provider."}</small>
			</label>
			{/* Never carry credentials or a tested book across server changes. */}
			<div key={`${preset}:${server}`} className={s.pair}>
				<label>
					Username
					<input
						name="user"
						type="text"
						autoComplete="off"
						autoCapitalize="none"
						spellCheck={false}
						required
						pattern="[^:]+"
						maxLength={320}
						onChange={reset}
					/>
				</label>
				<Password tested={making && !!books.length} reset={reset} />
			</div>
			{!preset && !books.length && <small>Use an app password if required.</small>}
			{!!books.length && (
				<>
					{books.length === 1 ? (
						<strong>Address book: {book?.name}</strong>
					) : (
						<label>
							Address book
							<select name="book" required value={id} onChange={(e) => pick(e.target.value)}>
								{!id && (
									<option value="" disabled>
										Choose an address book
									</option>
								)}
								{books.map((b) => (
									<option key={b.id} value={b.id}>
										{b.name}
										{b.readOnly ? " · Read-only" : ""}
									</option>
								))}
							</select>
						</label>
					)}
					<output ref={reveal}>
						{!book
							? `Found ${books.length} address books. Choose one to sync.`
							: book.readOnly
								? "Read-only. You can sync and export contacts, but not edit them."
								: "Changes and deletions here go directly to the server."}
					</output>
				</>
			)}
			{problem && (
				<div ref={reveal} role="alert" className={s.notice}>
					{problem} Enter the password again to retry.
				</div>
			)}
			{(!making || !books.length) && (
				<button ref={making ? reveal : undefined} type="submit" disabled={!!books.length && !book}>
					{books.length ? "Connect and sync" : making && props.testing ? "Testing…" : "Test connection"}
				</button>
			)}
		</form>
	);
}
