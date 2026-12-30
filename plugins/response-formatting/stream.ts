import type { Models } from "@earendil-works/pi-roam/v1/worker";

// Pi Roam 1.12 exposes the model catalog through a getter on each generation
// runtime, but has no hook for raw events. Wrap only this invocation's lookup,
// never the shared catalog or fetch. Restore it as soon as the stream starts.
export function observe(runtime: { readonly models: Models }, receive: (event: unknown) => void) {
  const descriptor = Object.getOwnPropertyDescriptor(runtime, "models");
  if (!descriptor?.configurable || !descriptor.get) return;
  const get = descriptor.get;
  Object.defineProperty(runtime, "models", { ...descriptor, get() {
    const models: Models = get.call(runtime);
    const stream: Models["streamSimple"] = (model, context, options) => {
      Object.defineProperty(runtime, "models", descriptor);
      const claude = model.api === "anthropic-messages" && /^https:\/\/api\.anthropic\.com\/?$/.test(model.baseUrl);
      const openai = model.api === "openai-responses" && model.baseUrl === "https://api.openai.com/v1";
      const codex = model.api === "openai-codex-responses" && model.baseUrl === "https://chatgpt.com/backend-api";
      if (!(claude || openai || codex)) return models.streamSimple(model, context, options);
      return models.streamSimple(model, context, { ...options,
        onProviderStreamEvent(event, sent) {
          receive(event);
          return options?.onProviderStreamEvent?.(event, sent);
        },
      });
    };
    return new Proxy(models, { get(target, key) {
      if (key === "streamSimple") return stream;
      const value = Reflect.get(target, key, target);
      return typeof value === "function" ? value.bind(target) : value;
    }});
  }});
}
