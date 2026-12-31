import { type ASTNode, autoClose, parseExpression, split, tokenize } from "@openuidev/lang-core";
import {
	build,
	type Display,
	type Field,
	type FormSpec,
	type Option,
	rootSchema,
	type Step,
	type Visual,
} from "./library.ts";

export const MAX_SOURCE = 16000;

// parseExpression is designed for streaming and can consume just a prefix. Check
// that a second call on the same line wasn't dropped. Allow trailing commas.
const comma = tokenize(",")[0].t;
const STATIC_ONLY =
	"Use components, literals, arrays and named references. No actions, expressions, queries or $state; controls own their state.";
function span(node: ASTNode): number {
	switch (node.k) {
		case "Comp":
			return 3 + node.args.reduce((n, child) => n + span(child), 0);
		case "Arr":
			return 2 + node.els.reduce((n, child) => n + span(child), 0);
		case "Null":
		case "Num":
		case "Str":
		case "Bool":
		case "Ref":
			return 1;
		default:
			throw new Error(STATIC_ONLY);
	}
}

// Use upstream's lexer, statement splitter and expression parser. Unlike the streaming
// renderer we must NOT silently drop a control (or auto-close a partial program).
function read(source: string) {
	if (!source.trim() || source.length > MAX_SOURCE || autoClose(source).wasIncomplete)
		throw new Error(`Expected a complete OpenUI program (1–${MAX_SOURCE} characters).`);
	const statements = new Map<string, ASTNode>();
	let end = 0;
	for (const statement of split(tokenize(source))) {
		if (source.slice(end, statement.start).trim())
			throw new Error("Expected one assignment per line, without Markdown fences.");
		end = statement.end ?? source.length;
		if (statements.has(statement.id)) throw new Error(`Duplicate statement ${statement.id}`);
		const expression = parseExpression(statement.tokens);
		if (span(expression) !== statement.tokens.filter((t) => t.t !== comma).length)
			throw new Error(`Unexpected tokens in ${statement.id}. Write one assignment per line.`);
		statements.set(statement.id, expression);
	}
	if (source.slice(end).trim() || !statements.has("root"))
		throw new Error("Use root = Component(...) and one named assignment per line. No Markdown fences.");
	const used = new Set<string>();
	// Bound expansion even for cycles or a chain of repeated references.
	let budget = 1500,
		chars = 32000;
	function resolve(node: ASTNode, depth: number): unknown {
		if (--budget < 0 || depth > 32)
			throw new Error("Too much nesting or repeated content. Check for circular references.");
		const visit = (child: ASTNode) => resolve(child, depth + 1);
		switch (node.k) {
			case "Ref": {
				const next = statements.get(node.n);
				if (!next) throw new Error(`Undefined reference: ${node.n}`);
				used.add(node.n);
				return visit(next);
			}
			case "Str":
				chars -= node.v.length;
				if (chars < 0) throw new Error("Too much repeated text.");
				return node.v;
			case "Num":
			case "Bool":
				return node.v;
			case "Null":
				return null;
			case "Arr":
				return node.els.map(visit);
			case "Comp":
				if (!node.fn) return build(node.name, node.args.map(visit));
				break;
		}
		throw new Error(STATIC_ONLY);
	}
	const result = resolve({ k: "Ref", n: "root" }, 0);
	for (const id of statements.keys())
		if (!used.has(id)) throw new Error(`Unused statement: ${id}. Include it in root or remove it.`);
	const root = rootSchema.safeParse(result);
	if (!root.success)
		throw new Error("Use a display, Stack([...]), Questions, Form or Wizard as root. Put inputs inside a form.");
	return root.data;
}

export function optionsOf(f: Extract<Field, { kind: "Question" }>) {
	return f.options.map(
		(item): Option => (typeof item === "string" ? { kind: "QuestionOption", value: item, label: item } : item),
	);
}
export function isField(item: Field | Visual): item is Field {
	return "name" in item;
}
export function isForm(item: FormSpec | Display): item is FormSpec {
	return item.kind === "Questions" || item.kind === "Form" || item.kind === "Wizard";
}
export function stepsOf(form: FormSpec): Step[] {
	if (form.kind === "Wizard") return form.steps;
	return [{ kind: "Step", title: form.title ?? "", fields: form.kind === "Form" ? form.fields : form.questions }];
}
export function actions(form: FormSpec) {
	return Array.isArray(form.submitLabel) ? form.submitLabel : [form.submitLabel ?? "Submit"];
}
function unique(list: string[], what: string) {
	if (new Set(list).size !== list.length) throw new Error(`Duplicate ${what}.`);
}
export function inRange(field: Extract<Field, { kind: "Slider" }>, value: number) {
	const ticks = (value - field.min) / (field.step ?? 1);
	return (
		Number.isFinite(ticks) && value >= field.min && value <= field.max && Math.abs(ticks - Math.round(ticks)) < 1e-7
	);
}
function checkField(f: Field) {
	if (f.kind === "Slider" && (!(f.min < f.max) || !inRange(f, f.initial) || !inRange(f, f.max)))
		throw new Error(`${f.name}: check min < max, initial value and step.`);
	if (f.kind === "Question") {
		const options = optionsOf(f);
		unique(
			options.map((o) => o.value),
			`option value in ${f.name}`,
		);
		if (!f.multiSelect && options.filter((o) => o.recommended).length > 1)
			throw new Error(`${f.name}: recommend at most one single choice.`);
	} else if ("options" in f) {
		unique(f.options, `option in ${f.name}`);
		const selected = f.kind === "Select" ? (f.initial ? [f.initial] : []) : (f.selected ?? []);
		unique(selected, `default in ${f.name}`);
		if (selected.some((value) => !f.options.includes(value)))
			throw new Error(`${f.name}: select a default from the options.`);
	}
}
function checkVisual(view: Visual) {
	if (view.kind === "Table") {
		unique(
			view.columns.map((c) => c.heading),
			"column heading",
		);
		if (view.columns.some((c) => c.values.length !== view.columns[0].values.length))
			throw new Error("Table columns must be the same length.");
	}
	if (view.kind === "BarChart") unique(view.labels, "bar label");
	if (view.kind === "BarChart" && view.values.length !== view.labels.length)
		throw new Error("BarChart needs one value per label.");
}
export function compile(ui: string, ask = false) {
	const root = read(ui);
	const items = root.kind === "Stack" ? root.items : [root];
	const forms = items.filter(isForm);
	if (forms.length > 1 || (ask && !forms.length))
		throw new Error("Include exactly one Questions, Form or Wizard to collect the answers together.");
	const form = forms.at(0);
	const fields: Field[] = [];
	for (const item of items) {
		if (isForm(item)) {
			unique(actions(item), "submit label");
			if (ask && actions(item).some((a) => a.toLowerCase() === "cancel"))
				throw new Error("Cancel is provided automatically. Only give labels that submit answers.");
			for (const step of stepsOf(item)) {
				if (!step.fields.some(isField)) throw new Error("Each form or step needs at least one input.");
				for (const child of step.fields) {
					if (isField(child)) {
						checkField(child);
						fields.push(child);
					} else checkVisual(child);
				}
			}
		} else if (item.kind === "DraftPrompt") {
			if (ask) throw new Error("DraftPrompt is for show_openui only.");
		} else if (item.kind === "Accordion" || item.kind === "Tabs") {
			unique(
				item.items.map((tab) => tab.id),
				"item ID",
			);
			for (const tab of item.items) tab.content.forEach(checkVisual);
		} else checkVisual(item);
	}
	if (fields.length > 40) throw new Error("Use at most 40 fields.");
	unique(
		fields.map((f) => f.name),
		"field name",
	);
	return {
		items,
		form,
		fields,
		direction: root.kind === "Stack" ? root.direction : undefined,
		gap: root.kind === "Stack" ? root.gap : undefined,
	};
}
export type Program = ReturnType<typeof compile>;
