import { providerToolsPlugin as providerTools } from "./plugin.ts";
import { toolSwitches, switchSchemas } from "@earendil-works/pi-roam/v1/harness";

export { providerTools };
const original = ["search", "codex"] as const;
export const names = [...original, "anthropic"] as const;
const switches = toolSwitches(original, "Provider tools");
const V1 = providerTools.thing("tools", {
  ...switches,
  seed: { name: switches.seed.name, input: { disabled: [...original, "manage" as const] } },
});
const next = toolSwitches(names, "Provider tools");
const { Disabled } = switchSchemas(names);
export const Kind = V1.evolve(
  e => e.state("disabled", Disabled).method("switchTool", next.methods.switchTool.args, Disabled),
  { input: next.input, seed: { name: next.seed.name, input: { disabled: [...names, "manage"] } } },
);
export const messages = providerTools.messages({ en: {
  title: "Provider tools",
  note: "Let selected providers search the web. Searches can incur charges and send queries outside Pi.",
  overridden: "Overridden here",
  source: (name: string) => `Reset will use settings from ${name}.`,
  fallback: "Reset will use the inherited settings.",
  preview: (api: string, codex: string, anthropic: string, manage: string) => `Inherited: Responses ${api} · Codex ${codex} · Claude ${anthropic} · Agent management ${manage}`,
  on: "on", off: "off",
  reset: "Reset to inherited",
  confirm: "Reset Provider tools to inherited settings?",
  detail: "This removes all local Provider tools choices, including agent management. Future changes from above will apply here. The parent settings will not change.",
  hidden: "This plugin adds no hosted tools here.",
  search: "Web search · OpenAI Responses",
  anthropic: "Web search · Anthropic Claude (experimental)",
  codex: "Web search · OpenAI Codex (experimental)",
}});
