# Provider response formatting

Install this directory as a Pi Roam plugin. Switch it on or off in Plugins independently of Provider tools. It has no search capability and needs no credentials.

For direct Anthropic Messages requests, with or without search, the worker joins consecutive plain text fragments before a completed answer is saved. This prevents Pi Roam from inserting paragraph breaks inside lists and sentences. It keeps the exact whitespace Claude supplied; it assumes bare adjacent blocks are continuations. Signed or annotated text, thinking and tools are boundaries. Streaming previews and previously saved answers are untouched.

This changes the stored answer and consequently future conversation context, not just the displayed HTML. Disable it if your adapter or renderer already handles text boundaries.

Run `npm test` and `npm run check` with Pi Roam 1.12 installed.

## Inline citations

Direct Anthropic Messages, OpenAI Responses and Codex Responses: append a numbered Markdown link at the cited text block or annotation endpoint when the provider supplies an HTTP(S) source. Repeated URLs reuse their number. If the final text cannot be matched, skip citations rather than guess. No extra API calls or source list.

`stream.ts` is the Pi Roam 1.12 compatibility layer. It temporarily wraps only the current generation runtime's models getter, restoring it on dispatch. It chains pi-ai's read-only stream observer without modifying the shared catalog. If the getter is unavailable the plugin skips interception. Recheck this integration after Durable upgrades.
