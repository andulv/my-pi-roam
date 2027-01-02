# Changelog

## [Unreleased]

- Open files in native tabs and split panes inside each Drive account, with or without a session. Double-click, press Ctrl/⌘ + Enter or choose **Open in new tab**. **Open in Google** opens a separate browser tab. Old session file tabs are not migrated.
- Resume the layout and folder context during page navigation. Remember tree visibility, width and sort order per account across reloads.
- Run offline regression examples by default. Keep one optional Pi/Chromium check for layout and access loss.
- Connect Google explains the site admin’s role and offers existing registrations only. Registration setup stays in Settings.
- **Breaking setup change:** Google App Registrations replaces Drive’s Google sign-in settings. Import each client JSON into a named registration and reconnect accounts. Old clients and grants are not migrated.
- Choose a registration for the Drive view, agents or both. The view and agents use separate client IDs. Desktop clients work locally; Web clients support remote sign-in and two consent screens in one flow.
- Drive can load without the registration plugin. Sign-in and subsequent access require an available registration and the connecting person’s permissions.
- Drive renews access automatically after a secret or redirect update on the same registration. Only sign-ins still in progress must restart.
- Disconnect forgets only this account’s local grants and cached access. It leaves Google consent, registrations and other connections intact.

## [0.1.0]

- Google accounts with access chosen per service, a Drive browser with Google's own editors, and new files.
- Google's Drive, Docs, Sheets and Slides tools for agents, with its questions answered in the chat, and `outline_doc`, `edit_doc`, `save_file` and `upload_file`.
- Takes over a client from another app, such as CatHerder's, by ID and secret, and signs in at an address registered for it.
- A compact tree with one line per file, and a folder's files as a sortable list with owner, date and size.
- An address bar with the Google address of the open file or folder. The view fills its page or pane to the edges.
- New opens a menu: a folder, document, spreadsheet, presentation or form under the name you give it, or files uploaded from your computer.
- A connected account is named after its address, unless you gave it another name.
- Rename, copy, move and trash files from a menu, for several at once, and move them by dragging onto a folder. Where Google refuses, a way to allow more. A shortcut is changed itself, never what it leads to.
- Google Drive's sign in menus and on an account's tab.
- The Drive view uses the Drive API over a client of its own: no questions from Google, Undo for the trash, uploads of any size, and rights apart from those of agents. One connect covers both.
- Says clearly when the client is set up, and leads on to connecting an account.
