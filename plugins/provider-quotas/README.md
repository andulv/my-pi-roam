# Provider Quotas

How much of each model provider's allowance is used and when it resets: Codex's five-hour and weekly windows, Claude's
five-hour and weekly limits (each model family's apart), Z.AI's windows and web searches, OpenCode Go's meters and
OpenRouter's credit, beside your sessions in Pi Roam. Read through Pi's own sign-ins, on the server, while a page shows
them.

A port of Pi Livecraft's providers-and-quotas panel to Pi Roam's ways: the quota is read through each model provider's
own `authorize` (never from a credential file), shown where Pi Roam shows things (a rail group, a command's sheet, the
composer's footer), and the provider's own Settings stay where the sign-in lives.

## What it shows

- **A Provider Quotas group in the coding rail**: one row per model provider you may read, its mark, its name and its binding
  windows as a line ("5h 1% · 7d 1%", "Thu 22:46"), the line coloured when a window is near or past its period's pace. A
  press opens every provider's card.
- **The command Provider Quotas** (⌘K): the same cards in a sheet, from anywhere.
- **The composer's footer**: the line for the provider of the session's model; a press opens that provider's card.
- **A card**: the provider's mark, name and plan (Pro, Plus, Max… as a chip), a way to its **Settings** (Sign in again,
  the key, the models), then a row per window: how much of the period has elapsed and how much is used ("0.9 of 5 hours
  - 1% used"), a bar with a mark for the period's progress, coloured by the pace (green within it, yellow near it, red
  well past it), when it resets, and a scoped window's share of the weekly limit. OpenRouter's card shows the credit left
  and what the key spent; Anthropic's the banked limit resets and the usage credits; Z.AI's its peak-priced hours on your
  clock. Under it, when it was read, and a stale marker with the error when the last read failed.

Nothing is invented: a window the provider didn't tell of is absent, never at zero; a provider with no quota source
(a compatible endpoint, Radius's models) says so; one whose sign-in has no limits (an API key) says so too.

## Who sees it, and when it reads

Whoever may **read** the model provider in Settings sees its quota; nobody else does, and a role taken away ends it at
once. A provider's service is asked only while a page shows its quota (the rail is shown, a sheet is open), at most every
five minutes per provider however many pages show it. A failed read is tried again after a minute; its error is shown
beside the last good figures, which stay for a quarter of an hour at most and a window only until it starts again, so an
expired sign-in never leaves old figures looking current. **Refresh** asks now.

## What it asks, and where keys go

Each read is one request as the server: the provider's request auth from its own `authorize`, used for that request and
never kept, sent to the provider's own address alone (a redirect is refused; a timeout is 15 s; an answer is at most
1 MiB). No key or token reaches the page, a log or an error. The account id Codex's endpoint names is read from the access
token's own claim, as pi-ai reads it at sign-in.

| Provider | Read from |
| --- | --- |
| OpenAI Codex (`openai-codex`, subscription) | `chatgpt.com/backend-api/wham/usage` and its rate-limit-reset credits |
| Anthropic (`anthropic`, subscription) | `api.anthropic.com/api/oauth/usage` (the limits Claude Code's `/usage` shows) and the OAuth profile for the plan |
| Z.AI (`zai`, `zai-coding-cn`) | the Coding Plan's `usage/quota/limit` at the provider's own address |
| OpenCode Go (`opencode-go`) | `opencode.ai/zen/go/v1/usage` |
| OpenRouter (`openrouter`) | `openrouter.ai/api/v1/credits` and `/key` |

These endpoints aren't all documented; a change at the provider shows as the card's error until this plugin is updated.

## Not read, and why

- **GitHub Copilot's monthly quota** wants the GitHub sign-in itself; a model provider's `authorize` hands out the
  short-lived Copilot token it's exchanged for, so the card says it can't be read rather than guessing.
- **Qwen Token Plan** needs a Bailian console session (`bl auth login --console`), not a Pi sign-in.
- **Z.AI's reset cards** live in ZCode's own account service behind its own sign-in.
- **Starting an unused period** (Livecraft's "Autostart unused periods") sends a prompt through a session; this plugin
  reads only.
- **Redeeming a banked reset** stays with the provider (claude.ai, the ChatGPT app).

## For plugin authors

A plugin that knows a model provider of its own contributes a quota source to `QuotaSources` (this repository's
`contract.server.ts`, one of `package.json`'s `exports` once published): `{ id, matches(account), read({ account,
authorize, defaultBaseUrl, context }) }`, answering windows, credits, resets, spend and plan, or `unavailable` with why.
The first source matching a provider's pi-ai type answers for it; `authorize` is the provider's own, held as the server.
`contract.web.ts` has `useProviderQuota` for a page that wants to draw a reading its own way.

## Develop

Needs Node 26.15.1 or newer (Pi Roam's own) and, for the page tests, Chrome or Chromium (`CHROMIUM_BIN` names one it
doesn't find by itself).

```sh
npm install --ignore-scripts
npm run format
npm run check
npm test
npm run test:page
```

`npm test` covers the parses of each provider's answer, the kept readings, the page's derivations, and the server on a
real Pi (`testServer`): a reading read through a provider's `authorize`, an outsider refused, a thing that is no model
provider, and `refresh`. `npm run test:page` runs the component tests in a real browser: a window row's words and meter,
a place's list, and a card's "not available". Both run the plugin from a copy whose `node_modules` is a link
(`test/plugin-copy.ts`, `test/run-page-tests.mjs`): Chord's plugin build classifies a reached file by the plugin's own
folder before the app's published API files, so the providers contract reached through a `node_modules` inside the plugin
folder reads as "outside the plugin's root", where the running Pi reaches it outside the plugin.

To photograph the rail's group and the sheet on the whole app:

```sh
node --import @earendil-works/pi-roam/v1/testing/register --test test/look.e2e.ts
```
