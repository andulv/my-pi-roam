# Provider tools

Adds provider-hosted web search to eligible generation requests. No separate search key. The model decides whether to search. Provider costs and data handling apply.

Install this folder as a local Pi Roam plugin and apply it. In Settings → Agent tools → Provider tools, all search switches and agent management start off. Enable OpenAI Responses, experimental Codex or experimental Anthropic Claude separately. For one session, open that session's Settings and choose **Override here** before editing. Set all switches as desired: the nearest configuration replaces the entire inherited set. Under **Overridden here**, review the inherited values and select **Reset to inherited** to remove the local override. Confirm to resume inheritance. Changes affect subsequent requests, not in-flight searches.

Only the standard OpenAI Responses, ChatGPT Codex and Anthropic Messages catalog URLs are matched. No proxy or Radius support. Turning off a switch stops this plugin adding search; it does not block search from other tools. An unsupported model/account may reject the request: turn off the corresponding switch and retry. No custom citation or search activity UI.

Development: `npm test`, `npm run check` with Pi Roam 1.12.0 installed. For a live check, use two sibling sessions with the same model, enable search in only one, and verify the outbound tool declarations differ. Verify a hosted search event and linked sources before relying on results.

## Anthropic Claude

Direct Anthropic Messages only. Basic `web_search_20250305` (no code execution), capped at three uses per API request, not per conversation. The organization must allow search and the model must support it. Existing configurations migrate with Claude off. Pi's current stream adapter delivers answer text but does not expose structured citations or server search result errors. Verify sources independently.

This plugin only configures outgoing requests. For Claude Markdown layout, install the independent Provider response formatting plugin.
