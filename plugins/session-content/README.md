# Session Content

The bar stays above the conversation as you scroll. It shows the session name and current activity, input and output tokens, cache hit rate, sent messages, attachments and mentions, assistant responses, tool calls, turns, compactions and estimated USD cost. Scroll the stats horizontally in narrow panes. Hover over tokens for exact counts and reported reasoning usage.

Tokens and cost use the current conversation’s usage ledger, including tool and summarization usage, not spend in other subagent conversations. Usage updates when reported, not on every streamed character. Turns count agent prompts, unlike sent messages which also include person-to-person chat.

Use the list icon in the top-right corner of the chat pane to open its table of contents. Select a numbered prompt or chat message to jump there using Pi Roam's transcript link. Only messages from people get numbered cards and determine their size. Messages from other sessions, agents and plugins use single-line links with the sender and a preview. Escape or an outside click dismisses the list. Context changes are dividers, not link targets.

The bar and outline share one live index. It reads older history in pages when needed and retains only compact summaries in the chat pane. Usage and elapsed time reflect recorded model responses and tools, not a live clock. There is no separate server, persistent index or model request.

Install this folder as a local Pi Roam plugin. For development use Pi Roam 1.12, Node 26.15.1+, `npm install`, `npm run check` and `npm test`.

Run `npm run test:page` with Chrome or Chromium (`CHROMIUM_BIN`) for the long-session navigation test.
