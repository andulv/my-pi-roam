import { defineFacet } from "@earendil-works/pi-roam/v1";
import { GenerationTask, hook } from "@earendil-works/pi-roam/v1/worker";
import { againWhen, managedPart, switchesTools, thingHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import { Kind, names } from "./contract.ts";
import { withSearch } from "./search.ts";

export default defineFacet((_host, self) => {
  thingHarness(self, Kind, things => {
    const ref = things.at(-1)?.ref;
    if (!ref?.granted.has("use") || !ref.disabled) return {};
    const disabled = ref.disabled;
    return {
      ...managedPart(disabled.value),
      again: againWhen([disabled], off => off.join(",")),
      hooks: [hook(GenerationTask, {
        beforeProviderRequest: ({ model, payload }) => withSearch(model, payload, disabled.value),
      })],
    };
  });
  switchesTools(self, Kind, {
    names, seed: "Provider tools",
    description: "Configure provider-hosted search, not a search function.",
    instructions: "search is for OpenAI Responses; codex is for Codex Responses; anthropic is for Claude Messages.",
  });
});
