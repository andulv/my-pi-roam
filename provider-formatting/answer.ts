import type { AssistantMessage } from "@earendil-works/pi-roam/v1/worker";

type Part = AssistantMessage["content"][number];

// Don't discard signatures or future citation metadata. A tool or thinking block
// separates text runs; only bare, contiguous text is one Markdown document.
function plain(part: Part | undefined): part is Extract<Part, { type: "text" }> {
  return part?.type === "text" && Object.keys(part).every(k => k === "type" || k === "text");
}

export function joinAnswer(parts: Part[]): Part[] {
  const result: Part[] = [];
  for (const part of parts) {
    const last = result.at(-1);
    if (plain(part) && plain(last)) {
      result[result.length - 1] = { type: "text", text: last.text + part.text };
    } else {
      result.push(part);
    }
  }
  return result.length === parts.length ? parts : result;
}

// Only completed direct Claude answers. The request hook never alters the payload.
export function formatter() {
  const direct = new WeakSet<object>();
  return {
    request(runtime: object, model: { api: string; baseUrl: string }) {
      if (model.api === "anthropic-messages" && /^https:\/\/api\.anthropic\.com\/?$/.test(model.baseUrl)) {
        direct.add(runtime);
      } else {
        direct.delete(runtime);
      }
    },
    response(runtime: object, message: Pick<AssistantMessage, "api" | "stopReason" | "content">) {
      if (!direct.delete(runtime) || message.api !== "anthropic-messages") return;
      if (message.stopReason !== "stop" && message.stopReason !== "length") return;
      const joined = joinAnswer(message.content);
      if (joined !== message.content) message.content = joined;
    },
  };
}
