# Changelog

## Unreleased

Show recipients in Sent instead of the sender, including the latest matching outgoing message in Threads mode.

Style formatted messages and HTML previews with compact sans-serif typography, light/dark colors and scrollable data tables. Permit the fixed reader stylesheet by hash in Pi’s page policy. Reload open browser tabs once after updating.

Always show the current folder under its icon at the far left. Allow the folder sidebar to be unpinned on wide panes and remember that preference per mailbox. Move refresh to the right of the account details.

Show time below each date, tighten pane spacing and add list, split and reader views. Remember the draggable split per mailbox. Stack the list and reader on small screens and offer a folder popover when the sidebar is hidden.

Show the same blue envelope on mailbox tabs and in the sidebar, including restored tabs.

Add Microsoft 365 / Outlook.com sign-in with pi.auth and PKCE. Store the shared app secret separately from rotating mailbox grants in Pi Secrets. Keep existing IMAPS password accounts, mbsync pull-only sync and Notmuch tools unchanged. Microsoft IMAP requires the SASL XOAUTH2 module (`libsasl2-modules-kdexoauth2` on Debian 13).

Compact the reader header. Show the primary email separately from the IMAP username, move refresh beside it and put settings at the right. Start with individual messages and show both grouping choices.

Open attachments in a reusable Pi Roam session pane or alongside standalone Mail. Keep the dialog on phones and via Shift-click or the expand button.

If Pi Files cannot fetch a local preview URL, display a PDF or picture directly from the attachment already in memory.

Preview attachments in place with Pi Files media and PDF viewers, Markdown, source text and sanitized HTML. Keep direct downloads separate and support keyboard navigation. Reload already-open pages once for the local blob policy.

Compact the toolbar, folders, message list and headers. Formatted messages now fill the reader’s remaining height, including in split panes.

Use the server's mail tools, SASL modules and native Notmuch manuals. Keep optional executable path overrides.

## [0.1.0]

Initial read-only Mailbox thing: password IMAPS, scheduled and manual mbsync, Maildir and Notmuch, reader and five native agent tools.
