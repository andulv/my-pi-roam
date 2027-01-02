# Calendar

Independent calendars and appointments for Pi Roam. Choose **Local calendar**, **Google Calendar** or **Microsoft 365 / Outlook.com** when you create a Calendar Thing.

![Month view with a selected day's appointments, example data](preview.png)

[Week preview](week.png) · [Phone preview](phone.png) · [Changes](CHANGELOG.md)

## Create a calendar

In a trusted workspace where you're an admin, choose **Settings → + New → Calendar**. Use the pencil to name it. Choose the [account type](create.png) and press **Make**.

- **Local calendar** (default): no sign-in required. Choose **Open calendar** if you started in Settings. Select a date and press **New** to add an appointment.
- **Google Calendar** or **Microsoft 365 / Outlook.com**: the selected sign-in form opens directly. Choose an application (a single choice is preselected) and sign in. If interrupted, reopen the calendar to continue, or choose **Use a local calendar instead**. No account is connected until sign-in succeeds.

Each calendar has its own database. A personal calendar and a team calendar can have completely different access settings.

Reopen a calendar in the same browser page to resume the date, view, time zone, search, open occurrence and unsaved edits. The page keeps these in memory, not browser storage. Save before reloading or closing the browser tab. An appointment draft stays with its original account and revision.

- **Month:** select a date to see its appointments, or open an appointment directly. The selected day's list moves below the calendar on small screens. On phones, dots indicate days with events. Click the selected date's heading to open Day.
- **Week / Day:** click an empty hour to create an appointment. Overlapping appointments appear side by side; all-day events stay at the top. Scroll horizontally on a phone in Week.
- **Agenda** lists the next 31 days from the selected day. **Search** covers 12 months around the selected month. Use previous/next to move the search by a year. Spaces separate terms; search ignores case and combining accents and includes titles, notes, locations and available guests. Large results are capped at 1,500 occurrences or about two million stored characters per view; a notice tells you when to narrow the window.
- **Time zones:** the display defaults to your device's zone; change it in this view's settings. New appointments use that zone unless you choose another. The editor shows the stored time zone. Times are precise to a minute. The last day in the all-day editor is inclusive; storage and iCalendar use an exclusive end. All-day dates never shift with the viewing zone.
- **Repeats:** local series repeat every day, week, month or year through an inclusive end date. Edit/delete applies to the whole series, not an exception. Missing dates and spring clock gaps are skipped, not shifted. New appointments in a clock gap are rejected; an ambiguous time selects the earlier occurrence. Timed repeats keep the first event's elapsed duration. Series are limited to 100 years, individual recurring events to 31 days.

| With focus in Calendar, outside text entry | Action |
|---|---|
| `M` · `W` · `D` · `A` | Month · Week · Day · Agenda |
| `T` · `←` / `→` · `↑` / `↓` | Today · previous/next day · previous/next week |
| `Page Up` / `Page Down` | Previous / next period |
| `N` · `E` | New appointment · edit the open appointment |
| `/` | Search; Enter opens the first result, Down moves to the list |
| `↑` / `↓` within an appointment list | Move between results |
| `Ctrl` or `⌘` + `Enter` | Save in the editor |
| `Esc` · `?` | Back or cancel · shortcut guide |

## Exchange and limitations

Import an iCalendar 2.0 `.ics` file through Settings on a **local** calendar. A file adds entries, never merges or updates; importing twice duplicates them. UTF-8 files up to 2 MiB and 2,000 appointments are supported. Timed events need a positive duration or end time. UTC, IANA zone names and floating times (assigned the selected display zone) are supported. Simple finite repeats can use `UNTIL` or `COUNT` (up to 10,000 counted occurrences per batch). Unsupported rules, exceptions or invalid appointments reject the batch without adding anything. Embedded zone rules are not installed; zone names use the host's time-zone database.

Export one appointment, a local series or the full calendar from the detail view or settings. Connected calendars export only cached occurrences, not provider series. Large exports are limited to 10,000 entries and 6 MiB of stored field data. This exchanges modeled appointment fields, **not** attendee lists, attachments, full formatting, reminders or other provider metadata. Protect downloads, which include notes. This version has no alarms, attendee invitations, RSVP, background sync, CalDAV subscriptions or agent tools.

## Optional sign-in

**Check the workspace audience first.** Viewers can see and export events, including private appointments. Editors can create, edit and delete appointments **at the provider**. Admins also connect, reconnect, sync and disconnect. These actions are for people only.

Choose your provider when creating the calendar. Existing empty local calendars still offer **Connect account** and the gear. A calendar with local data cannot be converted; create another instead. Reuse the client registration, **not** a mailbox, Contacts or Drive sign-in. Each Thing requests its own grant through Pi's `/x/pi.auth/callback` on the configured origin.

- **Google Calendar** uses the primary calendar. Configure [Google App Registrations](../google-auth/) for people, enable the [Google Calendar API](https://console.cloud.google.com/apis/library/calendar-json.googleapis.com), and allow the person signing in to use the registration. Select it and sign in. Requests `openid email https://www.googleapis.com/auth/calendar.events.owned`. External testing grants may expire after seven days. Use a Web client for remote access; Desktop requires loopback.
- **Outlook** uses the default calendar. Enable [Microsoft App Registrations](../microsoft-auth/). In workspace Settings, create and name a **Microsoft app registration** for an Entra Web app. Grant the app delegated Microsoft Graph `Calendars.ReadWrite` permission and allow the connecting person to use the registration. Choose that application, enter the primary Microsoft sign-in address and sign in. Requests `openid profile email offline_access https://graph.microsoft.com/Calendars.ReadWrite`, not IMAP. Outlook timed appointments are stored and edited in UTC, displayed in the selected zone.

Initial sign-in and **Sync calendar** download a 12-month window around the selected month, with a small boundary margin. Sync replaces the cached window only after a complete download. Navigate to another period and sync there to change the window. External edits are not pushed. Local browsing remains available if the provider is unreachable. A failed fetch keeps the previous snapshot. Saving or deleting writes to the provider immediately; no offline write queue. If a write times out, sync and inspect the provider before trying again.

Only ordinary, solo appointments are writable here. Meetings, recurring events, invitations and special or imprecisely represented events are read-only. Edit rich notes and detailed Outlook locations at the provider. The plugin requests no invitations. Updates/deletes recheck the event and its version before sending a conditional write. This reduces conflicts but cannot guarantee atomicity on every endpoint. Avoid concurrent changes, especially adding guests during a deletion: Microsoft can send cancellation mail for a meeting.

**Reconnect account** requires the same identity. Use it to choose an application if an Outlook calendar has no registration. Sync never switches applications automatically. **Disconnect and clear** forgets the grant and clears the cached events, not provider data or provider-side consent. Deleting the Thing removes its database. Refresh tokens live in Pi Secrets, not in SQLite. Back up `server/catherder.calendar/<thing>/calendar.sqlite` under Pi's data directory securely; the plugin does not encrypt SQLite.

## Install and verify

Use Pi Roam's supported Node version (26.15.1 or newer). Keep the sibling `google-auth` and `microsoft-auth` sources for their server contracts. From `plugins/pim/calendar/`:

```sh
npm ci --ignore-scripts
npm run check
npm test
```

Reinstall after changes to sibling contracts: `.npmrc` requests physical copies for Chord. Tests run offline with sample appointments and mock provider responses.

Register with `pi-roam plugin install /my-pi-roam/plugins/pim/calendar`. Check `pi-roam plugin list`. Only the selected sign-in provider needs its registration plugin running; local calendars need neither.
