import { useAction } from "@earendil-works/pi-roam/v1/web";
import { type KeyboardEvent, type ReactNode, useEffect, useId, useRef, useState } from "react";
import { addressKey, parseAddresses } from "./compose-model.ts";
import s from "./recipients.module.css";
import type { Held } from "./web.tsx";

export type Addresses = { to: string[]; cc: string[]; bcc: string[] };
const labels = { to: "To", cc: "Cc", bcc: "Bcc" };
const optional = ["cc", "bcc"] as const;

// Notmuch returns every participant in a matching message, not just the
// matching address. Use only literal word prefixes, then filter each mailbox.
function useSuggestions(held: Held, query: string) {
	const { overlap } = useAction(held);
	const read = held.can.read;
	const [result, setResult] = useState<{ query: string; matches: string[] }>();
	useEffect(() => {
		if (!read || !query || query.length > 320) return;
		const words = query.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
		const prefixes = words.filter((word) => word.length >= 2).slice(0, 4);
		if (!prefixes.length) return;
		const terms = (field: string) => prefixes.map((word) => `${field}:${word}*`).join(" and ");
		let current = true;
		const timer = setTimeout(async () => {
			const args = [
				"--format=json",
				"--output=sender",
				"--output=recipients",
				"--output=count",
				"--deduplicate=address",
				`(${terms("from")}) or (${terms("to")})`,
			];
			const r = await overlap((ctx) => read.run({ command: "address", args }, ctx));
			if (!current || r.kind !== "done" || r.value.error) return;
			try {
				const rows: { "name-addr": string; count: number }[] = JSON.parse(r.value.output);
				const matches = rows
					.filter((row) => {
						const address = row["name-addr"].toLowerCase();
						return !/[\r\n]/.test(address) && words.every((word) => address.includes(word));
					})
					.sort((a, b) => b.count - a.count)
					.map((row) => row["name-addr"]);
				setResult({ query, matches });
			} catch {
				// Suggestions are optional; even a broken index must not block typing.
			}
		}, 250);
		return () => {
			current = false;
			clearTimeout(timer);
		};
	}, [query, read, overlap]);
	return read && query === result?.query ? result.matches : [];
}

function Field({
	held,
	label,
	values,
	change,
	focus,
	children,
}: {
	held: Held;
	label: string;
	values: string[];
	change: (values: string[]) => void;
	focus: boolean;
	children?: ReactNode;
}) {
	const input = useRef<HTMLInputElement>(null);
	const list = useRef<HTMLDivElement>(null);
	const id = useId();
	// The draft owns even the unfinished last token, so unmounting before
	// blur (e.g. switching tabs) cannot lose what the person just typed.
	const [editing, edit] = useState(false);
	const text = editing ? (values.at(-1) ?? "") : "";
	const chips = editing ? values.slice(0, -1) : values;
	const [dismissed, dismiss] = useState(false);
	const [active, select] = useState(-1);
	const used = new Set(chips.map(addressKey));
	const options = useSuggestions(held, dismissed ? "" : text.trim())
		.filter((item) => !used.has(addressKey(item)))
		.slice(0, 6);
	const selected = options[active];
	useEffect(() => {
		if (focus) input.current?.focus();
	}, [focus]);
	useEffect(() => {
		if (selected) list.current?.children[active]?.scrollIntoView?.({ block: "nearest" });
	}, [active, selected]);

	function commit(items: string[]) {
		const next = [...chips];
		const seen = new Set(used);
		for (const item of items) {
			const key = addressKey(item);
			if (!seen.has(key)) next.push(item);
			seen.add(key);
		}
		edit(false);
		select(-1);
		if (next.length !== values.length || next.some((item, i) => item !== values[i])) change(next);
	}
	function type(value: string) {
		const raw = value.trimStart();
		if (raw === text) return;
		select(-1);
		dismiss(false);
		const parsed = parseAddresses(raw);
		// Separators inside quoted names are part of the token.
		if (parsed.length > 1 || (/[,;]$/.test(raw) && !parsed.at(-1)?.endsWith(raw.slice(-1)))) return commit(parsed);
		edit(!!raw);
		change(raw ? [...chips, raw] : chips);
	}
	function keyDown(e: KeyboardEvent<HTMLInputElement>) {
		if (e.nativeEvent.isComposing) return;
		if (options.length && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
			e.preventDefault();
			select(e.key === "ArrowDown" ? (active + 1) % options.length : active <= 0 ? options.length - 1 : active - 1);
		} else if (e.key === "Escape" && options.length) {
			e.preventDefault();
			e.stopPropagation();
			dismiss(true);
			select(-1);
		} else if (e.key === "Enter" || (e.key === "Tab" && selected && !e.shiftKey)) {
			if (e.key === "Enter") e.preventDefault();
			commit(selected ? [selected] : parseAddresses(text));
		} else if (e.key === "Backspace" && !text && chips.length) {
			e.preventDefault();
			edit(true);
			dismiss(true);
		}
	}
	return (
		<div className={s.row}>
			<label htmlFor={id}>{label}</label>
			<div className={s.entries}>
				{chips.map((address) => (
					<span key={address} className={s.chip} title={address}>
						<button
							type="button"
							className={s.edit}
							aria-label={`Edit ${address}`}
							onClick={() => {
								if (address !== values.at(-1)) change([...values.filter((v) => v !== address), address]);
								edit(true);
								dismiss(true);
								input.current?.focus();
							}}
						>
							{address}
						</button>
						<button
							type="button"
							className={s.remove}
							aria-label={`Remove ${address}`}
							onClick={() => {
								change(values.filter((v) => v !== address));
								input.current?.focus();
							}}
						>
							×
						</button>
					</span>
				))}
				<input
					ref={input}
					id={id}
					role="combobox"
					aria-autocomplete="list"
					aria-expanded={!!options.length}
					aria-controls={options.length ? `${id}-list` : undefined}
					aria-activedescendant={selected ? `${id}-${active}` : undefined}
					autoComplete="off"
					autoCapitalize="off"
					spellCheck={false}
					value={text}
					onChange={(e) => type(e.target.value)}
					onKeyDown={keyDown}
					onBlur={() => {
						if (editing) commit(parseAddresses(text));
					}}
					onPaste={(e) => {
						const pasted = e.clipboardData.getData("text/plain");
						if (!/[\r\n]/.test(pasted)) return;
						e.preventDefault();
						const { selectionStart, selectionEnd } = e.currentTarget;
						const raw = text.slice(0, selectionStart ?? 0) + pasted + text.slice(selectionEnd ?? text.length);
						commit(parseAddresses(raw).map((item) => item.replace(/[\r\n]+/g, " ")));
					}}
				/>
			</div>
			{children}
			{!!options.length && (
				<div ref={list} className={s.options} role="listbox" aria-label={`${label} suggestions`} id={`${id}-list`}>
					{options.map((address, i) => (
						<button
							key={address}
							id={`${id}-${i}`}
							type="button"
							tabIndex={-1}
							role="option"
							aria-selected={active === i}
							onMouseDown={(e) => e.preventDefault()}
							onClick={() => commit([address])}
							title={address}
						>
							{address}
						</button>
					))}
				</div>
			)}
		</div>
	);
}

export function Recipients({
	held,
	value,
	onChange,
	focusTo,
}: {
	held: Held;
	value: Addresses;
	onChange: (value: Addresses) => void;
	focusTo: boolean;
}) {
	const { to, cc, bcc } = value;
	const [shown, show] = useState({ cc: !!cc.length, bcc: !!bcc.length });
	const [focus, setFocus] = useState<keyof Addresses>();
	const hidden = optional.filter((key) => !shown[key] && !value[key].length);
	const buttons = hidden.map((key) => (
		<button
			type="button"
			key={key}
			className={s.show}
			onClick={() => {
				show({ ...shown, [key]: true });
				setFocus(key);
			}}
		>
			{labels[key]}
		</button>
	));
	return (["to", ...optional] as const).map((key) => {
		if (key !== "to" && hidden.includes(key)) return null;
		return (
			<Field
				key={key}
				held={held}
				label={labels[key]}
				values={value[key]}
				change={(items) => onChange({ to, cc, bcc, [key]: items })}
				focus={key === "to" ? focusTo && !focus : focus === key}
			>
				{key === "to" && buttons}
			</Field>
		);
	});
}
