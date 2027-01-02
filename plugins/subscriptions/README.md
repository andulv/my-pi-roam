# Subscriptions

Every AI provider's quota in one panel: how much of each window is used, how far the window has run, when it resets,
and what prepaid credit is left, so all providers are compared at a glance.

Needs: the Pi's owner, with an account at a supported provider.

| Provider | Shows |
|---|---|
| OpenAI Codex, GitHub Copilot, OpenCode Go, Z.AI | Quota |
| Anthropic, xAI | Quota, with a subscription sign-in |
| Radius, OpenRouter, DeepSeek, Moonshot AI | Balance |
| OpenAI with ChatGPT sign-in | A link to ChatGPT's usage page (that sign-in's token is not the one the usage endpoint takes) |

API key accounts of OpenAI and OpenAI Codex are skipped. Z.AI's card also counts the month's web searches and notes
the Coding Plan's peak-priced hours. OpenCode Go's monthly meter follows the billing cycle ending at its reset.

## Use

- **Pane:** **+ → Subscriptions** in a session, or **Open subscriptions** in the command menu. One card per provider:
  its mark, name, provider and models, how it is paid for (the plan when the provider tells one: Pro, Plus, Max…), and
  a ring per window. Open, a row per window: its figures on one line (`4 of 5 hours · 7% used`, `32 / 1,000 · 3.2%
  used`), the bar with its reset time on the next. The bar's fill is the share used, coloured by its pace (the
  interface's own colour within the period's pace, amber near it, red well past it); the tick is the time elapsed. A
  note appears under a bar only when it matters (`11h ahead of pace · limit in 3d 18h`). A card folds from its
  heading; the conversation's own provider is marked **(in use)** and never folds.
- **Composer:** the footer of every session's composer shows the conversation's provider as a ring and a line
  (`5h 7% · 7d 21%`), coloured by the worst of its windows' paces. Its popover shows that provider's card, refreshes
  it, and **Open in sidebar** opens the pane.
- **Anywhere else:** **Open subscriptions** in the command menu (Home, the start screen) shows the same panel over
  the page; Back, Escape or × closes it.
- **Send to Agent:** sends the active provider's percentages, without account names, balances or billing details.

**Stale** marks the figures after a failed check, which stay until the next good one. Nothing is invented: a window
without a reading is absent, never at zero; one never used folds away; a provider without a meter says so.

Only the Pi's owner sees the readings. Keys and tokens stay on the server; a provider is asked at most every five
minutes while a page shows its quota. Agents read `catherder__subscriptions__status` for providers they may use, and
open or close the pane with `catherder__subscriptions__pane__open` and `catherder__subscriptions__pane__close`.

## Credits

CatHerder's fork of `subscriptions` 0.1.2 by Ron Sanzone (MIT), itself a fork of `subscriptions` 0.1.12 by
[Rui Carmo](https://github.com/rcarmo/pi-roam-plugins) (MIT). The fork adds the Z.AI Coding Plan adapter and folds the
shared modules it used into the plugin. Licenses are in `THIRD-PARTY.md` and `KINTSUGI-LICENSE.txt`.

## Installation

One of CatHerder's plugins: `manifests/installed.json` installs it. `pi-roam plugin on catherder.subscriptions` turns it
on.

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

`npm test` covers each adapter's parse, the kept readings and the server on a real Pi. `npm run test:page` renders the
pane, the composer's gauge and the modal route in a real browser. To photograph them on the whole app, with readings a
file writes instead of any provider's:

```sh
node --import @earendil-works/pi-roam/v1/testing/register --test test/look.e2e.ts
```

The shots go to `/tmp/pi-roam-shots/`.
