# Customization log

## 2027-01-01
- Added [Agent Messages](plugins/agent-messages/): messages an agent sends to another session now show in its own chat with the recipient, full text and time, including those sent earlier. History copied from another session shows a short preview.

## 2026-12-31
- Added Session Icons: every session in the sidebar starts with a blue chat bubble in both Things layouts, so sessions stand out from places and things. Pinned sessions get it too; archived rows are unchanged.
- Pinned Tabs 0.2.0 keeps any chat, mailbox, document, terminal or browser in view while you open other things, including a second chat side by side. Chats pinned earlier need pinning again.
- Added OpenUI cards, forms and multi-step questions in chat, with Inbox support for questions that wait for an answer.
- Added Google App Registrations and moved Drive sign-in to named registrations. Re-import clients and reconnect accounts. Drive Disconnect now forgets only that instance, without revoking Google consent.
- The table of contents uses smaller type and tighter spacing at 8 and 20 messages.
- Made the Session Content header shorter, with lighter text and quieter statistics.
- Added Compact Layout with a personal Pane inset preference for desktop panes. The default is 4 px per side.

## 2026-12-30
- Added first-run instructions and install/enable/verify for the non-bundled plugins. Replaced the full inventory and instance-specific settings snapshot with a README plugin list and setup checklist.
- Standardized ten in-house plugins on `catherder.<feature>` and added Chat Bylines. The Browser fork retains its upstream identity. These are new plugin IDs: reconnect accounts and review tool settings; old data is not imported.
- Moved the checkout and all ten local plugin registrations to the `/my-pi-roam/` mount. Offline backups now archive the mount directly.
- Forked Pi Roam Browser into `plugins/browser` (from `badlogic/pi-roam-browser` at `f040fe8`) and registered it as the local source. It now hides automation markers that make Google reject sign-in as "not secure": a plain Chrome user agent instead of `HeadlessChrome` and no `navigator.webdriver`, on This device and on Chrome on another machine.
- Renamed the checkout to `my-pi-roam` and moved all nine local plugin sources into `plugins/`. Updated registrations, inventory, installation and backup paths.

- Established a local Git baseline, inventory, settings map, installer and encrypted offline backup/staging tools.
- Copied and verified Mail, Sticky Chat and Z.AI Tools, then re-registered them at `plugins/mail/`, `plugins/sticky-chat/` and `plugins/zai-tools/`. Removed the three original copies after verifying identical contents and active registrations.
