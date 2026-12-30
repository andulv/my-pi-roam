// OpenAI by API key (pi-ai's `openai` provider): a source that knows the account and can't read it. The five-hour and
// weekly windows belong to a ChatGPT subscription, read through the `openai-codex` provider (pi-ai's OAuth sign-in); an
// API key's account is pay-as-you-go and has none. The card says so, with the way to the windows, rather than "no
// source" or invented limits.

import type { QuotaSource } from "../contract.server.ts";

/** The source: every `openai` account (an API key's), read as unavailable. */
export function openAiApiKeySource(): QuotaSource {
	return {
		id: "openai-api-key",
		matches: (account) => account.providerType === "openai",
		read: async () => ({
			kind: "unavailable",
			why: {
				why: "api_key",
				detail:
					"The five-hour and weekly windows belong to a ChatGPT subscription: sign in with ChatGPT (the OpenAI Codex provider) to see them.",
			},
		}),
	};
}
