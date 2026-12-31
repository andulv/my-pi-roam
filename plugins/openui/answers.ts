import { z } from "zod";
import type { Field } from "./library.ts";
import { actions, inRange, optionsOf, type Program } from "./program.ts";

export type Value = string | string[] | number | boolean;
export type Values = Record<string, Value>;
export type Reply = { cancelled: boolean; values: Values; action?: string; comment?: string };
export function defaults(fields: Field[]): Values {
	return Object.fromEntries(
		fields.map((f) => {
			switch (f.kind) {
				case "Question": {
					const recommended = optionsOf(f)
						.filter((o) => o.recommended)
						.map((o) => o.value);
					return [f.name, f.multiSelect ? recommended : (recommended[0] ?? "")];
				}
				case "Chips":
				case "Checkboxes":
					return [f.name, f.selected ?? []];
				case "Switch":
					return [f.name, f.initial ?? false];
				default:
					return [f.name, f.initial ?? ""];
			}
		}),
	);
}
export function required(f: Field) {
	return f.kind === "Question" || ("required" in f && f.required === true);
}
export function valid(f: Field, value: Value | undefined): boolean {
	if (f.kind === "Slider") return typeof value === "number" && inRange(f, value);
	if (f.kind === "Switch") return typeof value === "boolean";
	if (value === undefined) return false;
	if (f.kind === "Question" || f.kind === "Chips" || f.kind === "Checkboxes") {
		const multi = f.kind !== "Question" || !!f.multiSelect;
		if (multi ? !Array.isArray(value) : typeof value !== "string") return false;
		const list = Array.isArray(value) ? value : [String(value)];
		if ((required(f) && list.length === 0) || new Set(list).size !== list.length) return false;
		const options = f.kind === "Question" ? optionsOf(f).map((o) => o.value) : f.options;
		const others = list.filter((item) => !options.includes(item));
		return (
			others.length === 0 ||
			(f.kind === "Question" &&
				!!f.allowText &&
				others.length === 1 &&
				!!others[0].trim() &&
				others[0].length <= 2000)
		);
	}
	if (typeof value !== "string" || value.length > 2000) return false;
	if (!value.trim()) return !required(f);
	if (f.kind === "Select") return f.options.includes(value);
	if (f.kind === "DatePicker") return z.iso.date().safeParse(value).success;
	return true;
}
// The same checks run in the card and on the server. Do not trust a client-supplied message.
export function checkReply({ fields, form }: Program, reply: Reply) {
	if (reply.cancelled) {
		if (Object.keys(reply.values).length || reply.action !== undefined)
			throw new Error("A cancellation cannot contain answers.");
		return;
	}
	if (!form || !reply.action || !actions(form).includes(reply.action)) throw new Error("Unknown action.");
	if (Object.keys(reply.values).length !== fields.length) throw new Error("Unexpected set of fields.");
	for (const f of fields) if (!valid(f, reply.values[f.name])) throw new Error(`Invalid value for ${f.name}.`);
}
function printed(value: Value) {
	if (Array.isArray(value)) return JSON.stringify(value);
	return typeof value === "string" && /[\r\n]/.test(value) ? JSON.stringify(value) : String(value);
}
export function message(reply: Reply) {
	const lines = [reply.cancelled ? "The user cancelled the questions." : reply.action];
	if (!reply.cancelled)
		for (const [name, value] of Object.entries(reply.values)) {
			if (value !== "") lines.push(`${name}: ${printed(value)}`);
		}
	if (reply.comment?.trim()) lines.push(`comment: ${printed(reply.comment.trim())}`);
	return lines.join("\n");
}
