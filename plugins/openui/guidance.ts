import { signatures } from "./library.ts";

export const mixed = `root = Form("Rollout", [Slider("percent", "Traffic (%)", 5, 100, 10, 5), Switch("alerts", "Notify team", true), DatePicker("start", "Start on")], "Use settings")`;
export const simple = `root = Questions([Question("target", "Where first?", ["Staging", "Production"], false, true)])`;
export const wizard = `root = Wizard("Project", [Step("Scope", [Chips("areas", "Include", ["UI", "API"], ["UI"])]), Step("Timing", [DatePicker("by", "Due", null, true)])])`;
export const summary = `root = Stack([BarChart("Time (ms)", ["Before", "After"], [94, 38]), Accordion([AccordionItem("why", "What changed?", [TextContent("Removed a second lookup.")])]), DraftPrompt("See traces", "Show me both traces.")])`;
export const askDescription = `Ask the person in chat and wait for their answers in this call (or cancellation). Group related decisions. Pick the controls that fit: ${mixed}\nFor distinct stages: ${wizard}\nFor simple choices: ${simple}\nQuestion options can also be QuestionOption(value, label, description?, recommended?). Recommended preselects. Returns the submit label and name: value lines. Comment and Cancel are built in. Never collect secrets.`;
export const showDescription = `Show a standalone interactive OpenUI card in chat, without waiting. Use proactively for comparisons, dashboards, drill-downs and optional follow-ups. Example: ${summary}\nDraftPrompt and form submits only stage a draft for review, never send it. No network access.`;
export function guidance(ask: boolean, show: boolean) {
	if (!ask && !show) return undefined;
	return [
		show
			? "Use show_openui without waiting to be asked when comparing options or metrics, exploring grouped findings, or offering interactive next steps. Use only verified data or clearly labeled examples. Follow with a short takeaway, not a repeat of the card."
			: "",
		ask
			? "Use ask_user_question when a decision really blocks progress. Prefer Form for mixed settings, sliders for ranges, Chips for multiple tags and Wizard for stages; Questions for a short list of alternatives. Don't ask about details you can determine."
			: "",
		"Keep simple answers in Markdown. Use a tool, NOT a code fence, for OpenUI. One assignment per line; positional arguments, null skips optional. No $state; defaults go on the controls. Field names are unique IDs. Select/Chips/Checkboxes take string options, Chips/Checkboxes defaults are arrays. Never request credentials. Local catalog (examples: pi__docs__tools__read({doc:'catherder.openui'})):",
		signatures(show),
	]
		.filter(Boolean)
		.join("\n");
}
