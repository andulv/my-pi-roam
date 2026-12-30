import { citations } from "./citations.ts";
import { observe } from "./stream.ts";
import { defineFacet } from "@earendil-works/pi-roam/v1";
import { defineExtension, GenerationTask, hook } from "@earendil-works/pi-roam/v1/worker";
import { HarnessPlugins } from "@earendil-works/pi-roam/v1/worker/harness";
import { formatter } from "./answer.ts";
import { formattingPlugin } from "./plugin.ts";

export default defineFacet((_host, self) => {
  const format = formatter();
  const pending = new WeakMap<object, ReturnType<typeof citations>>();
  self.contribute(HarnessPlugins, [defineExtension({
    name: formattingPlugin.id("answers"),
    hooks: [hook(GenerationTask, {
      beforeRequest: (_, runtime) => {
        const refs = citations();
        pending.set(runtime, refs);
        observe(runtime, refs.event);
        return undefined;
      },
      beforeProviderRequest: ({ model }, runtime) => {
        format.request(runtime, model);
        return undefined;
      },
      afterResponse: (message, runtime) => {
        pending.get(runtime)?.apply(message);
        pending.delete(runtime);
        format.response(runtime, message);
      },
    })],
  })]);
});
