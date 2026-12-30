// Pi Roam uses a thing ID as model.provider. Match the catalog endpoint and API instead.
type Target = { baseUrl: string; api: string };

// No mutation: other extensions and retries may reuse the original payload.
export function withSearch(model: Target, payload: unknown, disabled: readonly string[]) {
  const standard = model.baseUrl === "https://api.openai.com/v1" && model.api === "openai-responses";
  const codex = model.baseUrl === "https://chatgpt.com/backend-api" && model.api === "openai-codex-responses";
  const claude = model.api === "anthropic-messages" && /^https:\/\/api\.anthropic\.com\/?$/.test(model.baseUrl);
  if (!(standard || codex || claude)) return;
  if (disabled.includes(claude ? "anthropic" : standard ? "search" : "codex")) return;
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return;
  const body = payload as Record<string, unknown>;
  if (body.tool_choice === "none") return;
  const choice = body.tool_choice;
  if (choice && typeof choice === "object" && "type" in choice && choice.type === "none") return;
  const tools = body.tools === undefined ? [] : body.tools;
  if (!Array.isArray(tools) || tools.some(t => (claude && t?.name === "web_search") || /^web_search($|_)/.test(t?.type))) return;
  const search = claude
    ? { type: "web_search_20250305", name: "web_search", max_uses: 3 }
    : { type: "web_search" };
  return { payload: { ...body, tools: [...tools, search] } };
}
