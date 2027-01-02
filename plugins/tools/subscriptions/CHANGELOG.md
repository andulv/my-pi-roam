## [0.3.0] - CatHerder fork

### Changed

- The pane is the panel: one card per provider, open by default, each window one row (its figures, then its bar with
  the reset time beside it), coloured by its pace; the plan as a chip, the provider and its models under the name,
  unused limits folded away. The conversation's provider is marked and never folds.
- The composer's footer shows the conversation's provider as a ring and a line for the session's agents (`5h 7% · 7d
  21%`); its popover shows the card and opens the pane.
- The same panel is a modal route over any page, opened by **Open subscriptions** where no session area is.
- The rail's gauge beside Inbox, the sidebar list and the Settings section are gone, with their preference.
- OpenCode Go's monthly meter follows the billing cycle ending at its reset; Z.AI's web searches count against their
  limit in the row.

# Changelog

## [0.2.0] - CatHerder fork

### Added

- The Z.AI Coding Plan: its five-hour and weekly windows, the month's web searches, the plan and the peak-priced hours.

### Changed

- Renamed `catherder.subscriptions`; the upstream repository's shared modules are folded into the plugin.

## [0.1.2]

### Changed

- Plainer words in the settings.

## [0.1.1]

### Changed

- The icon takes the colors of your theme, light and dark.
- Small text uses Pi's own text size. Most of it is half a pixel larger.
- The README is shorter.
- Needs Pi Roam 1.12 or newer.

## [0.1.0] - 2026-12-26

- Forked from Rui Carmo’s `rcarmo.subscriptions` 0.1.12.
- The account list in the sidebar starts hidden. The ring beside **Inbox** is always there and can show it.
