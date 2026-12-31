// The argument order, diagnostics and inferred renderer types all come from this catalog.
// Component calls are OpenUI Lang, not JSX. Only the host owns state and actions.
import { z } from "zod";

const components = new Map<string, { signature: string; build(args: unknown[]): unknown }>();
function component<const N extends string, S extends Record<string, z.ZodType>>(kind: N, props: S) {
	const schema = z.object({ kind: z.literal(kind), ...props });
	const keys = Object.keys(props);
	const signature = `${kind}(${keys.map((k) => k + (props[k].isOptional() ? "?" : "")).join(", ")})`;
	components.set(kind, {
		signature,
		build(args) {
			if (args.length > keys.length) throw new Error(`Too many arguments for ${signature}`);
			const values = Object.fromEntries(keys.map((key, i) => [key, args[i] ?? undefined]));
			const checked = schema.safeParse({ kind, ...values });
			if (!checked.success) {
				const issue = checked.error.issues[0];
				throw new Error(`${signature}: ${issue.path.join(".")}: ${issue.message}`);
			}
			return checked.data;
		},
	});
	return schema;
}
export function build(name: string, args: unknown[]) {
	const entry = components.get(name);
	if (!entry) throw new Error(`Unknown component ${name}. Available: ${[...components.keys()].join(", ")}.`);
	return entry.build(args);
}
export function signatures(show: boolean) {
	return [...components]
		.filter(([name]) => show || name !== "DraftPrompt")
		.map(([, entry]) => entry.signature)
		.join("; ");
}
const label = z.string().trim().min(1).max(300);
const text = z.string().trim().min(1).max(8000);
const action = label.max(80).regex(/^[^\r\n]+$/, "Use a short, one-line action");
const title = label;
const name = z
	.string()
	.regex(/^[a-zA-Z][\w.-]{0,63}$/, "Use a short field ID, starting with a letter")
	.refine((n) => !(n in Object.prototype) && n !== "comment", "Reserved name");
const field = { name, label };
const option = component("QuestionOption", {
	value: label,
	label,
	description: text.optional(),
	recommended: z.boolean().optional(),
});
export type Option = z.infer<typeof option>;
const options = z
	.array(z.union([label, option]))
	.min(1)
	.max(40);
const question = component("Question", {
	name,
	question: label,
	options,
	multiSelect: z.boolean().optional(),
	allowText: z.boolean().optional(),
});
const choices = z.array(label).min(1).max(40);
const multiple = { ...field, options: choices, selected: z.array(label).optional(), required: z.boolean().optional() };
const line = {
	...field,
	initial: z.string().max(2000).optional(),
	required: z.boolean().optional(),
	placeholder: label.optional(),
};
const fields = [
	question,
	component("Input", line),
	component("TextArea", line),
	component("DatePicker", { ...field, initial: z.iso.date().optional(), required: z.boolean().optional() }),
	component("Select", { ...field, options: choices, initial: label.optional(), required: z.boolean().optional() }),
	component("Chips", multiple),
	component("Checkboxes", multiple),
	component("Switch", { ...field, initial: z.boolean().optional() }),
	component("Slider", {
		...field,
		min: z.number(),
		max: z.number(),
		initial: z.number(),
		step: z.number().positive().optional(),
		unit: label.optional(),
	}),
] as const;
export type Field = z.infer<(typeof fields)[number]>;

const cell = z.union([z.string().max(1000), z.number()]);
const col = component("Col", {
	heading: label,
	values: z.array(cell).min(1).max(80),
	format: z.enum(["number", "text"]).optional(),
});
const visuals = [
	component("TextContent", { text, size: z.enum(["small", "medium", "large"]).optional() }),
	component("TextCallout", { tone: z.enum(["info", "warning", "danger", "success"]), title, body: text.optional() }),
	component("ScrollingTextView", { title, text }),
	component("Metric", { label, value: cell, note: label.optional() }),
	component("BarChart", {
		title,
		labels: choices,
		values: z.array(z.number().nonnegative()).min(1),
		unit: label.optional(),
	}),
	component("Table", { columns: z.array(col).min(1).max(12) }),
] as const;
export type Visual = z.infer<(typeof visuals)[number]>;
const detail = { id: label, title, content: z.array(z.discriminatedUnion("kind", visuals)).min(1) };
const displays = [
	...visuals,
	component("Accordion", { items: z.array(component("AccordionItem", detail)).min(1) }),
	component("Tabs", { items: z.array(component("TabItem", detail)).min(1) }),
	component("DraftPrompt", { label: action, prompt: text }),
] as const;
export type Display = z.infer<(typeof displays)[number]>;
const contents = z.array(z.discriminatedUnion("kind", [...fields, ...visuals])).min(1);
const submitLabel = z.union([action, z.array(action).min(1).max(4)]).optional();
const step = component("Step", { title, fields: contents });
const forms = [
	component("Questions", { questions: z.array(question).min(1), title: title.optional(), submitLabel }),
	component("Form", { title, fields: contents, submitLabel }),
	component("Wizard", { title, steps: z.array(step).min(2).max(10), submitLabel }),
] as const;
export type FormSpec = z.infer<(typeof forms)[number]>;
export type Step = z.infer<typeof step>;
const items = [...displays, ...forms] as const;
const stack = component("Stack", {
	items: z.array(z.discriminatedUnion("kind", items)).min(1),
	direction: z.enum(["row", "column"]).optional(),
	gap: z.enum(["s", "m", "l"]).optional(),
});
export const rootSchema = z.discriminatedUnion("kind", [...items, stack]);
