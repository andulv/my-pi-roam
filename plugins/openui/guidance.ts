// A small working example per direct tool; the catalog and longer examples live in the plugin docs.
export const mixed = `root = Form("Rollout", [Slider("pct", "Traffic (%)", 0, 100, 10), Switch("notify", "Notify team", true)])`;
export const chart = `root = BarChart("Time (ms)", ["Before", "After"], [94, 38])`;
export const askDescription = `Ask in chat and wait for answers or cancellation. Group related inputs. Comment and Cancel are built in. Never collect secrets. Example: ${mixed}`;
export const showDescription = `Show an interactive card in chat without waiting. Forms and DraftPrompt stage a draft, never send it. Example: ${chart}`;

export function guidance(ask: boolean, show: boolean) {
	if (!ask && !show) return undefined;
	return [
		show &&
			"Use show_openui proactively for interactive comparisons, charts and drill-downs in chat. Keep simple replies in Markdown.",
		ask &&
			"Use ask_user_question when you need a decision to continue. Match the controls to the task: choices, sliders, forms or a wizard.",
		'Syntax and examples: pi__docs__tools__read({doc:"catherder.openui"}).',
	]
		.filter(Boolean)
		.join("\n");
}
