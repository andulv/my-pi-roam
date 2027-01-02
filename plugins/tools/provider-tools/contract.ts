import { providerToolsPlugin as providerTools } from "./plugin.ts";
import { toolSwitches } from "@earendil-works/pi-roam/v1/harness";

export { providerTools };
export const names = ["search", "codex", "anthropic"] as const;
const switches = toolSwitches(names, "Provider Tools");
export const Kind = providerTools.thing("tools", {
  ...switches,
  version: 2,
  seed: { name: switches.seed.name, input: { disabled: [...names, "manage"] } },
});
export const messages = providerTools.messages({ en: {
  title: "Provider Tools",
  note: "Let selected providers search the web. Searches can incur charges and send queries outside Pi.",
  overridden: "Overridden here",
  source: (name: string) => `Reset will use settings from ${name}.`,
  fallback: "Reset will use the inherited settings.",
  preview: (api: string, codex: string, anthropic: string, manage: string) => `Inherited: Responses ${api} · Codex ${codex} · Claude ${anthropic} · Agent management ${manage}`,
  on: "on", off: "off",
  reset: "Reset to inherited",
  confirm: "Reset Provider Tools to inherited settings?",
  detail: "This removes all local Provider Tools choices, including agent management. Future changes from above will apply here. The parent settings will not change.",
  hidden: "This plugin adds no hosted tools here.",
  search: "Web search · OpenAI Responses",
  anthropic: "Web search · Anthropic Claude (experimental)",
  codex: "Web search · OpenAI Codex (experimental)",
}});
