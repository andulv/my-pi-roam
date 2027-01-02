import { useId, useState } from "react";
import { required, type Value } from "./answers.ts";
import type { Field } from "./library.ts";
import s from "./openui.module.css";
import { optionsOf } from "./program.ts";

type Props = { field: Field; value: Value; change: (value: Value) => void; invalid: boolean; hideLabel?: boolean };
export function Control({ field: f, value, change, invalid, hideLabel }: Props) {
	const id = useId();
	// Keep the other input editable even when a prefix (e.g. "A" in "Arizona")
	// coincides with a choice. Store just its answer, never any editing state.
	const [typing, setTyping] = useState<string>();
	const title = f.kind === "Question" ? f.question : f.label;
	const label = (
		<span className={hideLabel ? s.sr : s.label}>
			{title}
			{required(f) ? " *" : ""}
		</span>
	);
	const error = invalid ? (
		<span className={s.error} role="alert" id={`${id}-error`}>
			Please {required(f) ? "complete" : "check"} this field.
		</span>
	) : null;
	const attrs = { id, "aria-invalid": invalid, "aria-describedby": invalid ? `${id}-error` : undefined };
	if (f.kind === "Slider")
		return (
			<div>
				<label htmlFor={id} className={s.row}>
					{label}
					<output className={s.value}>
						{value}
						{f.unit ? ` ${f.unit}` : ""}
					</output>
				</label>
				<input
					{...attrs}
					className={s.range}
					type="range"
					min={f.min}
					max={f.max}
					step={f.step ?? 1}
					value={Number(value)}
					onChange={(e) => change(e.currentTarget.valueAsNumber)}
				/>
				<div className={`${s.row} ${s.hint}`}>
					<span>{f.min}</span>
					<span>{f.max}</span>
				</div>
				{error}
			</div>
		);
	if (f.kind === "Switch")
		return (
			<label className={s.row}>
				{label}
				<input
					className={s.toggle}
					type="checkbox"
					role="switch"
					aria-checked={value === true}
					checked={value === true}
					onChange={(e) => change(e.target.checked)}
				/>
			</label>
		);
	if (f.kind === "Question" || f.kind === "Chips" || f.kind === "Checkboxes") {
		const multi = f.kind !== "Question" || f.multiSelect;
		const options =
			f.kind === "Question"
				? optionsOf(f)
				: f.options.map((x) => ({ value: x, label: x, description: undefined, recommended: false }));
		const all = Array.isArray(value) ? value : [String(value)];
		const picked = all.filter((x) => x !== typing && options.some((o) => o.value === x));
		const other = all.find((x) => !picked.includes(x)) ?? "";
		return (
			<fieldset className={s.group} {...attrs}>
				<legend>{label}</legend>
				<div className={f.kind === "Chips" ? s.chips : s.options}>
					{options.map((o) => (
						<label className={s.option} key={o.value}>
							<input
								name={id}
								type={multi ? "checkbox" : "radio"}
								value={o.value}
								checked={picked.includes(o.value)}
								onChange={(e) => {
									if (!multi || typing === o.value) setTyping(undefined);
									if (!multi) change(o.value);
									else
										change(
											e.target.checked ? [...new Set([...all, o.value])] : all.filter((x) => x !== o.value),
										);
								}}
							/>
							<span>
								{o.label}
								{o.recommended && <small className={s.recommended}>Recommended</small>}
								{o.description && <span className={s.note}>{o.description}</span>}
							</span>
						</label>
					))}
					{f.kind === "Question" && f.allowText && (
						<input
							className={s.box}
							placeholder="Other…"
							aria-label={`Other: ${title}`}
							maxLength={2000}
							value={other}
							onChange={(e) => {
								const text = e.currentTarget.value;
								setTyping(text);
								change(multi ? [...new Set([...picked, ...(text ? [text] : [])])] : text);
							}}
						/>
					)}
				</div>
				{error}
			</fieldset>
		);
	}
	const common = {
		...attrs,
		className: s.box,
		value: String(value),
		required: required(f),
		onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) =>
			change(e.currentTarget.value),
	};
	return (
		<div>
			<label htmlFor={id}>{label}</label>
			{f.kind === "Select" ? (
				<select {...common}>
					<option value="">Choose…</option>
					{f.options.map((x) => (
						<option key={x} value={x}>
							{x}
						</option>
					))}
				</select>
			) : f.kind === "TextArea" ? (
				<textarea {...common} rows={3} placeholder={f.placeholder} maxLength={2000} />
			) : (
				<input
					{...common}
					type={f.kind === "DatePicker" ? "date" : "text"}
					placeholder={f.kind === "Input" ? f.placeholder : undefined}
					maxLength={2000}
				/>
			)}
			{error}
		</div>
	);
}
