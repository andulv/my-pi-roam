# IMAP Mailboxes — compose, reply, drafts and sending

**Status:** Phases 1, 1b, 2, 3 and 4 implemented. IMAP publication and agent drafting are separate opt-ins. No sending.

**First release:** Write a new email or reply in Pi Roam, close it, reopen it, and find an editable draft in Outlook or Domeneshop webmail. Authorized agents can prepare drafts for review. Nothing can send mail yet.

**Second release:** A person can send the reviewed message from Pi Roam through the account’s existing provider. We do not need to operate an SMTP server.

Keep the current Mailbox plugin, Pi Secrets, Maildir, mbsync and Notmuch. No separate service, database or replacement sync engine. The editor must remain usable during a long mailbox sync.

## 1. Compose tabs and editor

- [x] Add **New mail** to the mailbox toolbar. Add **Reply**, **Reply all** and **Forward** to each message in the reader, including individual messages in a thread and separately opened messages.
- [x] Reuse the tab pattern in `message-pane.tsx`. Open New mail and message-list context menu drafts in their own movable tabs. Reader actions edit in place with a back arrow. Focus an existing tab when reopening the same draft. When running outside a session, use the same editor in the mailbox view with a way back to the list.
- [x] Keep only an opaque reference in the route and saved pane layout. Check Read access before showing a page-local message. Never put the body, recipients or credentials in URLs.

```text
✉ Re: Project update                                  ×
From      Anders <anders@example.com>
To        Peter Hansen ×                        Cc  Bcc
Subject   Re: Project update
───────────────────────────────────────────────────────
 B   I   U   │   Bullets   Numbers   Link   Quote   ↶ ↷

Hi Peter,

Thanks for the update.

On 30 Dec, Peter Hansen wrote:
───────────────────────────────────────────────────────
[Save draft]                   ✓ Saved to Drafts   [⋯]
```

**Editor choice:** Start with a small Tiptap compatibility check in an actual Pi Roam pane. Verify bundle size, keyboard shortcuts, paste, undo, focus and light/dark themes. Use only the extensions we need. If it proves too heavy or incompatible, ship a native textarea first rather than building a rich-text editor from scratch. Lexical is an alternative, not a second editor to maintain.

- [x] Use the configured sender identity. Support multiple recipients, removable address chips, optional Cc/Bcc and suggestions from the existing Notmuch address search. Allow incomplete drafts.
- [x] Support bold, italic, underline, lists, links, quotes and undo/redo. Clean pasted content. Include the formatted original directly in the editable body, without a disclosure control. No font or colour pickers.
- [x] Prefer Reply-To over From. Reply all deduplicates addresses and excludes the sender’s own identities. Never infer hidden recipients. Preserve `In-Reply-To` and `References`; avoid repeated `Re:` or `Fwd:` prefixes. Forward quoted content without carrying over recipients. Make it clear when original attachments are not included.

## 1b. Read HTML and normalize editable correspondence

- [x] Show original design in an isolated viewer with DOMPurify, no script execution, embedded images and optional external HTTPS resources. Only load external content on a click for that view.
- [x] Keep Tiptap for basic, Markdown-friendly formatting. Normalize editable replies and pasted content directly, without a Markdown round-trip. In an offline browser comparison on eight messages, both Squire and Turndown + GFM retained newsletter layout tables without a separate cleanup step. Keep those alternatives out of runtime dependencies. Keep Markdown interoperability in mind when adding agent draft tools.
- [x] Quote only selected text on reader Reply or Reply all; otherwise include the full editable quote. Keep a forward visible and locked below the note unless explicitly converted for editing.

### Follow-up for storage and publication

- [x] Load stored drafts after checking Compose access and include quoted content in the saved message. For locked forwards persist the untouched original body with the optional note; after unlocking persist the edited document instead. Never reconstruct either from the viewer or re-fetch the original to send.
- [x] Use **Nodemailer** server-side to build standard MIME drafts and, later, outgoing mail from the same data. Generate UTF-8 plain text and a sanitized HTML alternative for formatted messages. Keep draft identity separate from email Message-ID. Validate addresses before sending, reject header injection and do not let message content instruct the MIME builder to load paths or URLs.

## 2. Save locally while writing

- [x] Store one private working copy per person and draft in the mailbox’s Pi data directory, **outside the synchronized Maildir**. Use a stable draft ID, revision, timestamps, sender/recipients, subject, editable content, reply headers and last published revision (initially zero). Use atomic file replacement and a per-draft revision check. Independent of Organize, IMAP sync and the refresh interval.
- [x] Only save after an edit. Show **Saving…**, **Saved on Pi** and save errors. Save two seconds after typing stops, after one minute of continuous typing, on Ctrl/⌘+S, Save, Back or closing a compose tab. On failure retain the edit in the page, warn on unload and offer retry or saving as a new draft. Confirm explicit Discard.
- [x] Reopen local drafts in the existing Drafts folder, above provider messages. Use a virtual Drafts entry only when needed. Keep the two sources separate: no search, moving, publishing or sending of local drafts. Reload saved tabs by opaque reference.

## 3. Publish to the provider’s Drafts folder

**Decision: mbsync only.** No ImapFlow upload path. The composer saves locally. The existing refresh job handles publication, with no separate draft timer and no network request on Save or close. Interval 0 remains manual only.

- [x] Group **Enable draft sync** and the existing folder picker alongside Trash. Only human admins may opt in. An existing name is suggested but the folder is explicitly chosen. Settings are independent of Organizing. Untouched local drafts stay private. Gmail is excluded pending verification of its label semantics.
- [x] On ordinary refresh, pull external changes first. A draft edit targets the most recently saved revision. Write fresh MIME in the chosen Maildir with `DS` (Draft, Seen) and an independent Message-ID. Never edit a synchronized file in place. Batch outstanding work in a Drafts-only `PushNew PushOld` channel. Confirm the Maildir file is paired by mbsync before marking the exact previous file `T` and running a targeted `PushFlags` step. No second mailbox-wide sync, `PushGone`, broad expunge or subject matching. No extra IMAP calls when drafts have not changed.
- [x] Preserve the working copy, in-flight revision and retirement across interruptions. A concurrent save stays pending. If the provider copy is missing, replaced or no longer a draft, don't recreate it automatically. Keep local edits available for review and **Save as new draft**. Only Pi-created drafts with a personal working copy are editable. Filter matching message IDs before Notmuch paging and thread counts in Drafts.

### Provider trial — Domeneshop and Outlook.com

- [x] Tested mbsync creation, replacement, repeat sync and discard using only clearly labelled, synthetic messages in each account’s actual `\Drafts` folder. IMAP read-back verified `\Draft`, `\Seen`, Bcc, References and one active revision after replacement. Domeneshop retained the old message as `\Deleted`; Outlook removed it immediately. No test messages remained after UID-specific cleanup. No sending, changes to existing drafts or mailbox-wide expunge. ImapFlow was used for test inspection and exact cleanup only, not publication.
- [x] Isolated tests using the installed mbsync between two disposable Maildirs verified failed uploads, retries, concurrent edits, external removal, discard and Notmuch de-duplication with Organizing both on and off. MIME round-trips covered UTF-8, reply headers and formatting. Chromium against an isolated Pi verified save, reload, sync, replace, reopen and discard alongside an unrelated provider draft.
- [ ] Independently verify the compose screen and formatting in each provider’s signed-in webmail UI. The IMAP checks are not a webmail UI test. Verify externally sent drafts during the separately approved sending trial in phase 5.

## 4. Permissions and agent tools

- [x] Separate agent-only `agentCompose` from human Compose, Organize and human-only Manage. Require both an Editor/Admin grant and per-mailbox opt-in. Agents may edit explicitly shared working copies, not private drafts. Normal IMAP publication makes synchronized drafts readable to everyone with mailbox Read access.
- [x] Expose `create_draft`, `reply_draft`, `list_drafts`, `get_draft` and `update_draft`. Reuse recipient/thread preparation, HTML sanitization, revision checks and publication. Support precise text changes outside quotes and preserve locked forwards. No agent discard or send tool. Treat mail as untrusted data.
- [x] Let human Editors/Admins open and revise agent-created drafts in the same composer. Share or revoke access on individual drafts. Refresh clean editors on a new revision and preserve simultaneous typing until the person chooses how to reconcile.
- [x] Verify authorization, replies from a synthetic Notmuch index, concurrent edits, sharing and revocation. Exercise the real editor, worker identity and mbsync against isolated test mailboxes in Chromium. Signed-in provider webmail UI verification remains separate.

**Release gate:** A person or authorized agent can prepare a draft, the person can revise it in Pi, and the same draft can be finished in another mail client. No SMTP credentials or additional Microsoft sending permission are required for this release.

## 5. Human-only sending via SMTP

Add **Send** only after the draft workflow works reliably. Use Nodemailer with authenticated SMTP submission and verified TLS. Suggested starting settings, to confirm against each provider before enabling:

| Provider | Submission host | Port / security | Authentication |
| --- | --- | --- | --- |
| Domeneshop | `smtp.domeneshop.no` | 587 / require STARTTLS | Username and password |
| Outlook.com | `smtp-mail.outlook.com` | 587 / require STARTTLS | OAuth2 |
| Microsoft 365 | `smtp.office365.com` | 587 / require STARTTLS | OAuth2, subject to tenant policy |

- [ ] Let a human administrator configure and test SMTP per account without sending mail. Store credentials in Pi Secrets. For Microsoft, add delegated `SMTP.Send` and request fresh consent only when enabling sending. Existing IMAP-only grants must keep working. Consider Microsoft Graph separately only if SMTP is unavailable.
- [ ] Require a human with explicit Send permission and a deliberate **Send** action. Validate the current revision and recipients, preserve Bcc delivery without exposing Bcc headers to recipients, and prevent double submission.
- [ ] On rejection, keep the draft. If acceptance is uncertain after a disconnect, show **Delivery status unknown** and do not automatically resend. SMTP acceptance is not proof of delivery.
- [ ] Verify whether each provider automatically files a copy in Sent. Support **Provider saves a copy** or **Pi saves a copy** with a Sent folder picker. After acceptance, retire the draft. If Sent filing or draft cleanup fails, report that separately and retry only the failed filing or cleanup, never the send.
- [ ] With explicit approval, send a test message to an address controlled by the owner. Check thread placement, formatting, Bcc privacy, exactly one Sent copy and removal of the sent draft.

## 6. Attachments, signatures and polish

Add file attachments, forwarding with attachment selection, per-account signatures and keyboard shortcuts. Prioritize attachments earlier if needed for the first usable release. Never silently drop an attachment. Keep any future agent sending or approval workflow a separate decision.

## Implementation map and checks

- **UI:** `web.tsx`, `reader.tsx`, `message-pane.tsx`, `connect.tsx`, `mail.module.css`; keep the composer in its own component.
- **Shared/server:** `contract.ts`, `server.ts`, `worker.ts`, `sync.ts`, `folder-server.ts`, `microsoft.ts`. Keep draft storage, MIME construction and SMTP submission separate so drafting does not depend on SMTP.
- **Checks:** Add focused tests for recipients and threading, MIME round-trips, autosave during sync, stale revisions, permissions and send failure handling. Run `npm run check`, `npm test` and `npm run test:page` in the plugin directory. Use synthetic messages for automated tests and the two real providers for approved interoperability checks. Update `README.md` and `CHANGELOG.md` as each phase ships.
