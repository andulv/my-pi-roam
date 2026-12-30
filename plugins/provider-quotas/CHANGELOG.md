# Changelog

## [0.1.0]

### Added

- A Quotas group in the coding rail, the command Quotas and the composer's footer line, each holding a provider's quota
  while it shows.
- Sources for OpenAI Codex, Anthropic, Z.AI, OpenCode Go and OpenRouter, read on the server through the model provider's
  own `authorize`; GitHub Copilot's monthly quota said unreadable through a model provider's sign-in.
- `ProviderQuota` (`catherder.provider-quotas.provider-quota`) for whoever may read the provider, and `QuotaSources` for a plugin to add
  a provider of its own.
