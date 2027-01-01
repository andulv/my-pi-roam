# Changelog

## Unreleased

Use the native mailbox tab icon without storing mailbox IDs or injecting styles. Replace the Pi, browser and IMAP test setups with offline regression tests and one optional SMTP check.

Resume the current folder, search, results page, preview, scroll positions and tab layout when returning to a mailbox within the same page. Remember grouping and list/split preferences across reloads. Pause UI polling and the read timer while the mailbox tab is hidden.

Group Connection and Sending under Account settings. Show saved settings as compact rows and expand only the controls and help you need. Keep Sending open after Microsoft authorization without enabling it automatically.

Allow Contacts sign-in in the creation dialog for people who can make an address book. Renewals still require management access to the created book.

Allow Calendar and Contacts to reuse the Microsoft application registration with their own consent, without sharing mailbox tokens or changing mail permissions.

Add opt-in, human-only Send with authenticated SMTP, verified TLS and separate Microsoft consent. Submit the reviewed revision, protect Bcc, preserve uncertain submissions and retry Sent filing or draft cleanup without resending. Verify the Domeneshop and Gmail round trip with a blind copy to Outlook.

Let authorized agents and people take turns on new messages and replies. Agent drafting is off by default. Share individual working copies, edit agent-created drafts in Drafts, and resolve competing edits without overwriting them. Agents cannot send.

Add opt-in draft sync alongside the Trash settings. On ordinary refresh mbsync publishes new and edited drafts to the configured IMAP folder, confirms replacements before retiring prior revisions and keeps an editable working copy on Pi. Synced drafts are visible to mailbox readers. Keep unsupported external drafts read-only and warn on conflicting changes. Gmail remains local-only for drafts.

Save private drafts on Pi for human Editors and Admins. Autosave after two seconds of inactivity, save immediately with Ctrl/⌘+S, Back or tab close, and reopen saved work from Drafts. Revision checks protect concurrent changes. Local saves work during mail sync, without enabling Organizing. Provider drafts remain read-only in the composer.

Read HTML with original styles, layout, links and embedded images in a scriptless sandbox. Compact viewing controls share the reply row. External HTTPS images and styles load only on request for that view. HTML attachment previews remain offline.

Reply to a selection or edit the whole simplified quote. Retain emphasis, links and data tables, strip layout tables and hidden preview text, and render dividers as lines rather than editor-sized boxes. Forward keeps the original visible and locked below the note until **Edit forwarded message** is chosen.

Add **New mail**, **Reply**, **Reply all** and **Forward**. Edit directly in the reader, or right-click a message in the list to compose in a separate Mail tab. Includes address suggestions from Notmuch, Cc/Bcc, basic rich text and the formatted original message in the editor. Attachments are not forwarded yet.

Connect Gmail through a registered Google app or a Google app password. Both methods use read-only IMAP by default. Agents with Read can use the same local Notmuch tools for every provider, including existing Gmail connections. Enable organizing after the first sync to create folders and subfolders, mark mail read, move messages, use Trash and move folders. Gmail message moves use native IMAP MOVE rather than uploading another copy and flagging the original for deletion. Google sign-in checks the account and IMAP before saving, and reconnects without replacing a working grant on failure. Gmail now explains download limits, simultaneous connections and refused IMAP sign-ins, with separate guidance for setup, automatic retries and manual refresh.

Use Pi Roam’s native tabs and splits inside each mailbox, whether opened alone, in a session or in Tiles. Double-click, the context menu, Ctrl/⌘+Enter and the reader header open a message or thread in a Mail tab. Attachments and drafts use the same layout. No session side parts or new browser windows.

Align sibling folder names with or without a chevron and increase the indent between levels in the sidebar and dropdown.

Explain unavailable folder deletion in the context menu: **Already in Trash** or **Trash not configured**.

Start folders collapsed, tighten indentation and align the folder selector with a smaller rotating pin. Keyboard navigation now selects the folder it opens. Add right-click folder properties and, with organizing enabled, subfolder creation, drag-and-drop or menu moves, and confirmed moves to Trash. Folder moves use IMAP RENAME with an interruption journal.

Prefer sanitized formatted mail when available. With Organize access and mailbox opt-in, mark unread messages read after three visible seconds in the viewer. Use an icon-only Trash button for messages.

Drag individual messages or checked batches to folders, including nested and unpinned destinations. Add range and page selection, keyboard selection and a shortcut guide. Keep the list in place during refreshes and retain failed selections after partial moves.

Add a resizable folder sidebar, individual and global collapse controls, and keyboard navigation shared with the dropdown. Align selection controls with the list, distinguish unread senders, and replace the emoji attachment marker with a paperclip icon.

Show live mbsync counters during pending edits, an estimated upload percentage, and elapsed and idle time in the sync panel. Include progress in the mailbox status tool.

Move New folder to the top of the folder list. Give the sidebar its own toolbar pushpin in panes wider than 720 px. Opening the folder dropdown no longer unpins the sidebar.

Show the filtered message or thread total in the list footer and add first and last page buttons.

Show unread and total counts together in the sidebar and folder popup, with only the muted total for fully read folders.

Sync automatically after a short pause in organizing, unless the account is manual-only. Show **syncing** instead of **pending** on the change count during a refresh.

Add per-mailbox, opt-in organizing for Editors and Admins. Create folders, move selected messages or move to a configured Trash through the reader or agent tools. Show pending local edits until refresh and indexing succeed. Detect rejected IMAP commands even when mbsync exits successfully. Existing connections remain pull-only until enabled.

Show live first-sync message and folder counts, elapsed time, slow activity and separate search indexing progress. Report the failed stage and recovery steps without showing private server output.

Check new Microsoft app credentials with an OpenID-only sign-in before saving, flag pasted IDs and masked values as you type, and explain redirect, consent and sign-in errors. Check new IMAP passwords with a folder listing before storing them. Failed validation keeps the previous credential.

Show recipients in Sent instead of the sender, including the latest matching outgoing message in Threads mode.

Style formatted messages and HTML previews with compact sans-serif typography, light/dark colors and scrollable data tables. Permit the fixed reader stylesheet by hash in Pi’s page policy. Reload open browser tabs once after updating.

Always show the current folder under its icon at the far left. Allow the folder sidebar to be unpinned on wide panes and remember that preference per mailbox. Move refresh to the right of the account details.

Show time below each date, tighten pane spacing and add list, split and reader views. Remember the draggable split per mailbox. Stack the list and reader on small screens and offer a folder popover when the sidebar is hidden.

Show the same blue envelope on mailbox tabs and in the sidebar, including restored tabs.

Add Microsoft 365 / Outlook.com sign-in with pi.auth and PKCE. Store the shared app secret separately from rotating mailbox grants in Pi Secrets. Keep existing IMAPS password accounts, mbsync pull-only sync and Notmuch tools unchanged. Microsoft IMAP requires the SASL XOAUTH2 module (`libsasl2-modules-kdexoauth2` on Debian 13).

Compact the reader header. Show the primary email separately from the IMAP username, move refresh beside it and put settings at the right. Start with individual messages and show both grouping choices.

Open attachments in a reusable Mail tab. Keep the dialog on phones and via Shift-click or the expand button.

If Pi Files cannot fetch a local preview URL, display a PDF or picture directly from the attachment already in memory.

Preview attachments in place with Pi Files media and PDF viewers, Markdown, source text and sanitized HTML. Keep direct downloads separate and support keyboard navigation. Reload already-open pages once for the local blob policy.

Compact the toolbar, folders, message list and headers. Formatted messages now fill the reader’s remaining height, including in split panes.

Use the server's mail tools, SASL modules and native Notmuch manuals. Keep optional executable path overrides.

## [0.1.0]

Initial read-only Mailbox thing: password IMAPS, scheduled and manual mbsync, Maildir and Notmuch, reader and five native agent tools.
