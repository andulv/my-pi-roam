// The sources this plugin contributes: one per pi-ai provider whose quotas it can read through Pi's own sign-in. Each
// is a module of its own with the endpoint it reads and its parse; a provider nobody here knows (a compatible endpoint,
// Radius's models) shows no quota, and another plugin may contribute a source of its own for its provider.

import { anthropicSource } from "./anthropic.ts";
import { githubCopilotSource } from "./github-copilot.ts";
import { openAiApiKeySource } from "./openai-api-key.ts";
import { openAiCodexSource } from "./openai-codex.ts";
import { openCodeGoSource } from "./opencode-go.ts";
import { openRouterSource } from "./openrouter.ts";
import { zaiSource } from "./zai.ts";

export { anthropicSource, anthropicWindows, readAnthropic } from "./anthropic.ts";
export { githubCopilotSource } from "./github-copilot.ts";
export { failureWords, fetchJson, ServiceRefusal, ServiceUnreachable } from "./http.ts";
export { openAiApiKeySource } from "./openai-api-key.ts";
export {
	accountIdOf,
	codexResets,
	codexWindows,
	openAiCodexSource,
	readCodex,
} from "./openai-codex.ts";
export { openCodeGoSource, openCodeGoWindows, readOpenCodeGo } from "./opencode-go.ts";
export { openRouterCredits, openRouterSource, readOpenRouter } from "./openrouter.ts";
export { businessFailure, readZai, zaiSource, zaiWindows } from "./zai.ts";

/** Every source, in the order the registry gets them (the first matching an account answers for it). */
export const sources = [
	openAiCodexSource(),
	openAiApiKeySource(),
	anthropicSource(),
	zaiSource(),
	openCodeGoSource(),
	openRouterSource(),
	githubCopilotSource(),
];
