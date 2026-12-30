// GitHub Copilot: a source that knows the account and can't read it. Copilot's monthly quotas (premium interactions,
// chat, completions) come from `GET https://api.github.com/copilot_internal/user`, which wants the GitHub OAuth token a
// person signed in with. What a model provider's `authorize` hands out is the short-lived Copilot API token that token is
// exchanged for, so this plugin never sees the one it would need; reading the credential store itself isn't this
// plugin's to do (the Pi keeps it in Secrets, for requests). The card says so, in the words of `QuotaUnavailable`, rather
// than inventing limits or staying silently blank.

import type { QuotaSource } from "../contract.server.ts";

/** The Copilot source: every `github-copilot` account, read as unavailable. */
export function githubCopilotSource(): QuotaSource {
	return {
		id: "github-copilot",
		matches: (account) => account.providerType === "github-copilot",
		read: async () => ({
			kind: "unavailable",
			why: {
				why: "not_readable",
				detail:
					"Copilot's monthly quota needs the GitHub sign-in itself, which a model provider's authorize doesn't give.",
			},
		}),
	};
}
