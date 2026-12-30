# Customization log

## 2026-12-30
- Moved the checkout and all ten local plugin registrations to the `/my-pi-roam/` mount. Offline backups now archive the mount directly.
- Forked Pi Roam Browser into `plugins/browser` (from `badlogic/pi-roam-browser` at `f040fe8`) and registered it as the local source. It now hides automation markers that make Google reject sign-in as "not secure": a plain Chrome user agent instead of `HeadlessChrome` and no `navigator.webdriver`, on This device and on Chrome on another machine.
- Renamed the checkout to `my-pi-roam` and moved all nine local plugin sources into `plugins/`. Updated registrations, inventory, installation and backup paths.

- Established a local Git baseline, inventory, settings map, installer and encrypted offline backup/staging tools.
- Copied and verified Mail, Sticky Chat and Z.AI Tools, then re-registered them at `plugins/mail/`, `plugins/sticky-chat/` and `plugins/zai-tools/`. Removed the three original copies after verifying identical contents and active registrations.
