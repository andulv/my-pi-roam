# Customization log

## 2026-12-30
- Renamed the checkout to `my-pi-roam` and moved all nine local plugin sources into `plugins/`. Updated registrations, inventory, installation and backup paths.

- Established a local Git baseline, inventory, settings map, installer and encrypted offline backup/staging tools.
- Copied and verified Mail, Sticky Chat and Z.AI Tools, then re-registered them at `plugins/mail/`, `plugins/sticky-chat/` and `plugins/zai-tools/`. The old directories below are unregistered fallback copies, not working sources. Keep until separately reviewed:
  - `/work/roam-mail/`
  - `/work/roam-sticky-chat/`
  - `/work/.local/share/pi/scratch/01a2c3ad-b9d9-74a9-80eb-1ab82b5f5e2e/zai-tools/`
