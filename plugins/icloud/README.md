# iCloud

One Apple Account per iCloud tab. Browse Photos and Drive; open other services from **More**. All operations are read-only on iCloud. Nothing is indexed or synchronized in the background. This plugin has no agent tools.

## Connect

1. In a **private** workspace choose **Settings → + New → iCloud**. Check both permissions before connecting.
2. Enter the primary Apple Account email and normal password in the tab, not chat. This unofficial web client does not use app-specific passwords. Approve the Apple prompt and enter the verification code. Hardware key challenges aren't supported.
3. If Apple requests web access, approve it on a trusted device. Reconnect if the session expires. Disconnect removes the local account and session files; it doesn't revoke Apple's server-side session.

**Connect and browse iCloud** permits sign-in, disconnect, browsing and downloading Photos and Drive. **Browse additional iCloud services** includes that access plus More, including private notes and last reported device locations. Both are for people, Admin by default. Keep the server and backups private: the password passes through Pi but isn't saved by the plugin. Account and Apple session files are stored under the server data directory with OS permissions, not plugin encryption. The session itself can grant more access than this UI exposes.

## Photos

Open **Albums** to browse collections and album folders. **Browse shared…** requests Shared Library and Shared Albums separately from personal browsing. Apple may not offer either service; a shared copy may be smaller than the original. Recently Added follows addition order, not capture date.

- Collection ordering and supported date ranges query iCloud. Additional sorts apply only to loaded rows. The album-name filter narrows the loaded list locally. **Load more** adds up to 48 items. Counts use Apple's total when available. Byte totals cover known sizes of listed or selected originals, not the full library or folder contents.
- Open an item. Use **← / →** within loaded files, **I** for Info and **Esc** to close. Click the preview to toggle zoom. Info also offers available versions such as Live Photo motion, alternate originals, adjustments and thumbnails. Playback depends on Apple renditions and browser codecs. Preview limit: 64 MiB.
- **Refresh** reloads the listing. Six recent collections are kept in memory for up to three minutes; thumbnails load near the viewport. After a long idle period refresh if a file or cursor expires.

## Drive and copies

Navigate by folder and breadcrumb. Sorting and type filters are local to the current folder. **More → Recently Deleted · Drive** lists files only, without restoring or deleting them.

| Action | Result |
|---|---|
| Download | Browser download of the original. Use Select, Ctrl/Cmd-click or Shift-click for up to 200 items in a streamed ZIP. |
| Save to project… | Copies selected originals through the browser one at a time via Pi Files. Check the displayed destination (workspace default folder) or pick another folder on that machine. Requires machine Use. Existing names detected before upload, hidden or unsupported names, unknown sizes and files above 128 MiB are skipped. Avoid concurrent writes to the same names. Closing cancels pending transfers, not completed copies. |
| Open in Pi | After saving one file, open its local copy in the session File pane if available. Use Show as to switch registered viewers. Edits are not sent back to Apple. |

**Project copies are accessible to people and agents with access to that folder.** Use Download instead if the file should stay off the project machine.

## More

No service here is fetched until selected. Available data depends on what Apple permits for the account.

- **Notes**: private folders, 50 recent notes or up to 200 per folder. Plain text and available attachment downloads. Locked notes stay locked.
- **Reminders**: open items by list, optionally including completed items. Dates, flags, tags, descriptions and recurrence indicators; up to 300 per request, no attachment downloads.
- **Calendar**: one month at a time, ordered locally. **Apple Invites** shows event details without guest records or RSVP actions.
- **Storage**: quota, usage and categories supplied by Apple, not a scan of files.
- **Devices & Find My**: registered devices. Choose Find My separately for reported battery and last known coordinates. No requests for a fresh location, family tracking, device commands or polling. **Family Sharing** lists members and available roles. Membership and registered devices are cached for the connection.
- **Hide My Email**: aliases, labels, notes and status where supplied.

## Install and check

On the Linux Pi host, as the Pi user, run `sh setup.sh` in this directory before installing and after changing `bridge.py`. Requires Python 3.13 with venv. It installs pinned unofficial [pyicloud](https://github.com/timlaing/pyicloud) and the helper under `~/.local/share/catherder-icloud`. Apply the plugin after updating the helper. No network listener or separate daemon is needed.

Run `node_modules/.bin/tsc -p .`, `pi-roam plugin check .` and `~/.local/share/catherder-icloud/bin/python -B test_bridge.py` for offline checks.
