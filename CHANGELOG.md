# Customization log

## 2027-01-02
- Include the Docker image and instance deployment scripts. Group local plugins by purpose and discover them automatically. Follow the latest Pi Roam build and the upstream plugins in `external-plugins.txt`.
- [Microsoft App Registrations](plugins/pim/microsoft-auth/) replaces the Global Microsoft Mail sign-in configuration. Create a named registration for the same Entra application and reconnect each Microsoft account. Calendar and Contacts no longer depend on IMAP Mailboxes.
- [Android](plugins/integrations/android/) 0.16.0 adds Native Home, shared storage, photos, SMS reading and sending, library views, contacts, call history, clipboard and dialer. Human administrators only.

## 2027-01-01
- Added [Chisel](plugins/integrations/chisel/): one outbound client per Pi and a single private TCP forward. Android can test and switch to it with its existing credentials. Removed the shared Docker network.
- Added [Android](plugins/integrations/android/): a project thing with its own settings, the PlainApp web UI on the LAN and a Native tab for read-only device checks over pinned HTTPS, with credentials in the Pi vault.
- Replaced Pinned Tabs with [Tiles](https://github.com/nwyin/pi-roam-tiles). Alt-click a chat or document in the sidebar to open it beside the current view.
- Added [Agent Messages](plugins/interface/agent-messages/): messages an agent sends to another session now show in its own chat with the recipient, full text and time, including those sent earlier. History copied from another session shows a short preview.
- Contacts 0.6.1 shows all four address book sources with descriptions in New. Setup stays in the same dialog.
- Contacts 0.6.0 completes setup in New. Each book has one source. Convert to local keeps downloaded contacts, groups and favorites without touching the remote book.
- Contacts 0.5.0 uses one CardDAV form for all servers. Enter a URL directly or use an optional preset.
- Contacts 0.4.1 follows public HTTPS CardDAV discovery across hosts without provider-specific exceptions.
- Contacts 0.4.0 offers CardDAV with Domeneshop, iCloud, Nextcloud, Fastmail and custom public HTTPS servers. Existing Domeneshop books stay connected.
- Subscriptions 0.3.0 shows every provider's quota as one panel of cards, open by default: each window one row with its figures, its bar and reset time, coloured by its pace. The ring beside Inbox, the sidebar list and the Settings section are gone; the composer's footer shows the current provider's limits and opens the pane, and **Open subscriptions** shows the panel from anywhere.
- Contacts 0.3.0 adds Domeneshop CardDAV: test the mailbox login, choose an address book, sync external changes and safely resolve conflicting edits.
- Calendar 0.2.0 offers Local, Google and Outlook in New. Remote calendars open the selected sign-in form after creation and resume unfinished setup on reopening.
- Chat Bylines fits more text on screen with smaller message type, tighter line spacing and more compact headings, lists and tables in replies.

## 2026-12-31
- Session Content now reserves numbered outline cards for people and shows agent exchanges as single-line links.
- Added [Calendar](plugins/pim/calendar/): schedules per Thing, with keyboard navigation, local repeating appointments, time zones, iCalendar exchange and optional Google Calendar and Outlook connections.
- Added [Contacts](plugins/pim/contacts/): a local address book per Thing, with keyboard navigation, vCard import/export and optional Google Contacts and Outlook connections.
- Added Session Icons: every session in the sidebar starts with a blue chat bubble in both Things layouts, so sessions stand out from places and things. Pinned sessions get it too; archived rows are unchanged.
- Pinned Tabs 0.2.0 keeps any chat, mailbox, document, terminal or browser in view while you open other things, including a second chat side by side. Chats pinned earlier need pinning again. Close whatever is open beside a pin with the × on its tab.
- Added OpenUI cards, forms and multi-step questions in chat, with Inbox support for questions that wait for an answer.
- Added Google App Registrations and moved Drive sign-in to named registrations. Re-import clients and reconnect accounts. Drive Disconnect now forgets only that instance, without revoking Google consent.
- The table of contents uses smaller type and tighter spacing at 8 and 20 messages.
- Made the Session Content header shorter, with lighter text and quieter statistics.
- Added Compact Layout with a personal Pane inset preference for desktop panes. The default is 4 px per side.

## 2026-12-30
- Added first-run instructions and install/enable/verify for the non-bundled plugins. Replaced the full inventory and instance-specific settings snapshot with a README plugin list and setup checklist.
- Standardized ten in-house plugins on `catherder.<feature>` and added Chat Bylines. The Browser fork retains its upstream identity. These are new plugin IDs: reconnect accounts and review tool settings; old data is not imported.
- Moved the checkout and all ten local plugin registrations to the `/my-pi-roam/` mount. Offline backups now archive the mount directly.
- Forked Pi Roam Browser into `plugins/integrations/browser` (from `badlogic/pi-roam-browser` at `f040fe8`) and registered it as the local source. It now hides automation markers that make Google reject sign-in as "not secure": a plain Chrome user agent instead of `HeadlessChrome` and no `navigator.webdriver`, on This device and on Chrome on another machine.
- Renamed the checkout to `my-pi-roam` and moved all nine local plugin sources into `plugins/`. Updated registrations, inventory, installation and backup paths.

- Established a local Git baseline, inventory, settings map, installer and encrypted offline backup/staging tools.
- Copied and verified Mail, Sticky Chat and Z.AI Tools, then re-registered them at `plugins/mail/`, `plugins/sticky-chat/` and `plugins/tools/zai-tools/`. Removed the three original copies after verifying identical contents and active registrations.
