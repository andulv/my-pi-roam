# Calendar changes

## Unreleased

- Choose a named Microsoft app registration when connecting Outlook. IMAP Mailboxes is no longer required. For a calendar without a registration, use **Reconnect account** and sign in to the same account.

## [0.2.0]

- Choose Local, Google or Microsoft 365 / Outlook.com in the New dialog. The chosen provider’s sign-in appears directly in the new Thing or its Settings. Unfinished setup resumes on reopening; use the local option instead at any point before connecting.
- Existing local data and connected accounts retain their settings. Only admins can finish setup.

## [0.1.0]

- Added independent local calendars with month, week, day and agenda views, search, keyboard navigation, time zones, all-day appointments and finite repeating series.
- Added iCalendar import/export and optional Google Calendar and Outlook connections. Synchronization is manual; plain appointment edits are immediate. Meetings and provider series remain read-only.
