# iCloud

One Apple Account per iCloud tab. Photos opens first. Switch between Photos, Drive, Notes, Reminders and Calendar in the toolbar. The **Settings** gear opens account controls. All operations are read-only on iCloud. Nothing is indexed or synchronized in the background. This plugin has no agent tools.

## Connect

1. In a **private** workspace choose **Settings → + New → iCloud**. Check both permissions before connecting.
2. Enter the primary Apple Account email and normal password in the tab, not chat. This unofficial web client does not use app-specific passwords. Approve the Apple prompt and enter the verification code. Hardware key challenges aren't supported.
3. If Apple requests web access, approve it on a trusted device. Reconnect if the session expires. **Settings → Account → Disconnect…** removes the local account and session files; it doesn't revoke Apple's server-side session.

**Connect and browse iCloud** permits sign-in, disconnect, browsing and downloading Photos and Drive. **Browse additional iCloud services** also permits Notes, Reminders, Calendar, Recently Deleted in Drive, Storage and account details including last reported device locations. Both are for people, Admin by default. Keep the server and backups private: the password passes through Pi but isn't saved by the plugin. Account and Apple session files are stored under the server data directory with OS permissions, not plugin encryption. The session itself can grant more access than this UI exposes.

## Photos

Open **Albums** to browse collections and album folders. **Browse shared…** requests Shared Library and Shared Albums separately from personal browsing. Apple may not offer either service; a shared copy may be smaller than the original. Recently Added follows addition order, not capture date.

- Collection ordering and supported date ranges query iCloud. Additional sorts apply only to loaded rows. The album-name filter narrows the loaded list locally. **Load more** adds up to 48 items. Counts use Apple's total when available. Byte totals cover known sizes of listed or selected originals, not the full library or folder contents.
- Open an item. Use **← / →** within loaded files, **I** for Info and **Esc** to close. Click the preview to toggle zoom. Info also offers available versions such as Live Photo motion, alternate originals, adjustments and thumbnails. Playback depends on Apple renditions and browser codecs. Preview limit: 64 MiB.
- **Refresh** reloads the listing. Six recent collections are kept in memory for up to three minutes; thumbnails load near the viewport. After a long idle period refresh if a file or cursor expires.

## Drive and copies

Photos and Drive retain their own layout, filters, position and selection while the tab stays open. Navigate Drive by folder and breadcrumb. Text previews read up to 500 KB, including for larger files. Sorting and type filters are local to the current folder. **Recently Deleted** lists Drive items without downloading, restoring or deleting them. **Storage** shows account-wide usage and categories from Apple, without scanning your files. Return to **Files** to resume browsing.

| Action | Result |
|---|---|
| Download | Browser download of the original. Use Select, Ctrl/Cmd-click or Shift-click for up to 200 items in a streamed ZIP. |
| Save to project… | Copies selected originals through the browser one at a time via Pi Files. Check the displayed destination (workspace default folder) or pick another folder on that machine. Requires machine Use. Existing names detected before upload, hidden or unsupported names, unknown sizes and files above 128 MiB are skipped. The byte count is checked before writing. Avoid concurrent writes to the same names. Closing cancels pending transfers, not completed copies. |
| Open in Pi | After saving one file, open its local copy in the session File pane if available. Use Show as to switch registered viewers. Edits are not sent back to Apple. |

**Project copies are accessible to people and agents with access to that folder.** Use Download instead if the file should stay off the project machine.

## Notes, Reminders and Calendar

- **Notes** opens the 50 most recent summaries. Choose a private folder for up to 200 notes. Select a note to load its plain text and available attachments. Locked notes stay locked. On narrow screens, **‹ Notes** returns to the list.
- **Reminders** opens lists. Select a list to see up to 300 reminders with due dates, flags, tags and descriptions. **Include completed** requests a new listing without downloading media. If Apple reports no Reminders database, check whether Reminders is enabled for this account.
- **Calendar → Agenda** starts with the current month on your device. Use the arrows, month picker or **This month**. Only iCloud events are included, grouped by day and ordered locally. **Apple Invites** shows event details without guest records or RSVP actions.

## Settings

Open the gear in the upper right. **Account** shows the session and disconnect action. **Back** or **Done** returns to your previous view. Each service loads only when selected. Apple can deny one service while allowing others.

- **Devices** lists registered hardware. **Find My** is independent: it shows reported battery and last known coordinates. No requests for a fresh location, family tracking, commands or polling.
- **Family Sharing** lists members and available roles. Membership and registered devices are cached for the connection.
- **Hide My Email** lists aliases, labels, notes and status where supplied.

## Install and check

On the Linux Pi host, as the Pi user, run `sh setup.sh` in this directory before installing and after changing `bridge.py`. Requires Python 3.13 with venv. It installs pinned unofficial [pyicloud](https://github.com/timlaing/pyicloud) and the helper under `~/.local/share/catherder-icloud`. Apply the plugin after updating the helper. No network listener or separate daemon is needed.

Run `node_modules/.bin/tsc -p .`, `pi-roam plugin check .` and `~/.local/share/catherder-icloud/bin/python -B test_bridge.py` for offline checks.
