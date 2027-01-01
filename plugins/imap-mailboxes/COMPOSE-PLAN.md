# IMAP Mailboxes — compose, reply, drafts and sending

**Status:** Phases 1–5 implemented. IMAP publication, agent drafting and human-only sending are separate opt-ins. Live SMTP verified for Domeneshop and Gmail. Microsoft SMTP requires fresh human consent.

**First release:** Write a new email or reply in Pi Roam, close it, reopen it, and find an editable draft in Outlook or Domeneshop webmail. Authorized agents can prepare drafts for review. Saving a draft never sends it.

**Second release:** A person can send the reviewed message from Pi Roam through the account’s existing provider. We do not need to operate an SMTP server.

Keep the current Mailbox plugin, Pi Secrets, Maildir, mbsync and Notmuch. No separate service, database or replacement sync engine. The editor must remain usable during a long mailbox sync.

## 1. Compose tabs and editor

- [x] Add **New mail** to the mailbox toolbar. Add **Reply**, **Reply all** and **Forward** to each message in the reader, including individual messages in a thread and separately opened messages.
- [x] Open New mail and message-list drafts in movable mailbox tabs. Reader actions edit in place with a back arrow. Resume an existing draft in one editor, regardless of where the mailbox is hosted.
- [x] Keep the layout in page memory. Require Read access before showing mail. Never put message details, recipients or credentials in URLs or browser storage.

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
- [x] Use **Nodemailer** server-side to build standard MIME drafts and outgoing mail from the same data. Generate UTF-8 plain text and a sanitized HTML alternative for formatted messages. Keep draft identity separate from email Message-ID. Validate addresses before sending, reject header injection and do not let message content instruct the MIME builder to load paths or URLs.

## 2. Save locally while writing

- [x] Store one private working copy per person and draft in the mailbox’s Pi data directory, **outside the synchronized Maildir**. Use a stable draft ID, revision, timestamps, sender/recipients, subject, editable content, reply headers and last published revision (initially zero). Use atomic file replacement and a per-draft revision check. Independent of Organize, IMAP sync and the refresh interval.
- [x] Only save after an edit. Show **Saving…**, **Saved on Pi** and save errors. Save two seconds after typing stops, after one minute of continuous typing, on Ctrl/⌘+S, Save, Back or closing a compose tab. On failure retain the edit in the page, warn on unload and offer retry or saving as a new draft. Confirm explicit Discard.
- [x] Reopen local drafts in the existing Drafts folder, above provider messages. Use a virtual Drafts entry only when needed. Keep the two sources separate: no search or moving of private working copies.

## 3. Publish to the provider’s Drafts folder

**Decision: mbsync only.** No ImapFlow upload path. The composer saves locally. The existing refresh job handles publication, with no separate draft timer and no network request on Save or close. Interval 0 remains manual only.

- [x] Group **Enable draft sync** and the existing folder picker alongside Trash. Only human admins may opt in. An existing name is suggested but the folder is explicitly chosen. Settings are independent of Organizing. Untouched local drafts stay private. Gmail is excluded pending verification of its label semantics.
- [x] On ordinary refresh, pull external changes first. A draft edit targets the most recently saved revision. Write fresh MIME in the chosen Maildir with `DS` (Draft, Seen) and an independent Message-ID. Never edit a synchronized file in place. Batch outstanding work in a Drafts-only `PushNew PushOld` channel. Confirm the Maildir file is paired by mbsync before marking the exact previous file `T` and running a targeted `PushFlags` step. No second mailbox-wide sync, `PushGone`, broad expunge or subject matching. No extra IMAP calls when drafts have not changed.
- [x] Preserve the working copy, in-flight revision and retirement across interruptions. A concurrent save stays pending. If the provider copy is missing, replaced or no longer a draft, don't recreate it automatically. Keep local edits available for review and **Save as new draft**. Only Pi-created drafts with a personal working copy are editable. Filter matching message IDs before Notmuch paging and thread counts in Drafts.

### Provider trial — Domeneshop and Outlook.com

- [x] Tested mbsync creation, replacement, repeat sync and discard using only clearly labelled, synthetic messages in each account’s actual `\Drafts` folder. IMAP read-back verified `\Draft`, `\Seen`, Bcc, References and one active revision after replacement. Domeneshop retained the old message as `\Deleted`; Outlook removed it immediately. No test messages remained after UID-specific cleanup. No sending, changes to existing drafts or mailbox-wide expunge. ImapFlow was used for test inspection and exact cleanup only, not publication.
- [x] Isolated tests using the installed mbsync between two disposable Maildirs verified failed uploads, retries, concurrent edits, external removal, discard and Notmuch de-duplication with Organizing both on and off. MIME round-trips covered UTF-8, reply headers and formatting. Chromium against an isolated Pi verified save, reload, sync, replace, reopen and discard alongside an unrelated provider draft.
- [ ] Independently verify the compose screen and formatting in each provider’s signed-in webmail UI. The IMAP checks are not a webmail UI test. An external webmail client sending an edited draft remains a separate interoperability check.

## 4. Permissions and agent tools

- [x] Separate agent-only `agentCompose` from human Compose, Organize and human-only Manage. Require both an Editor/Admin grant and per-mailbox opt-in. Agents may edit explicitly shared working copies, not private drafts. Normal IMAP publication makes synchronized drafts readable to everyone with mailbox Read access.
- [x] Expose `create_draft`, `reply_draft`, `list_drafts`, `get_draft` and `update_draft`. Reuse recipient/thread preparation, HTML sanitization, revision checks and publication. Support precise text changes outside quotes and preserve locked forwards. No agent discard or send tool. Treat mail as untrusted data.
- [x] Let human Editors/Admins open and revise agent-created drafts in the same composer. Share or revoke access on individual drafts. Refresh clean editors on a new revision and preserve simultaneous typing until the person chooses how to reconcile.
- [x] Verify authorization, replies from a synthetic Notmuch index, concurrent edits, sharing and revocation. Exercise the real editor, worker identity and mbsync against isolated test mailboxes in Chromium. Signed-in provider webmail UI verification remains separate.

**Release gate:** A person or authorized agent can prepare a draft, the person can revise it in Pi, and the same draft can be finished in another mail client. No SMTP credentials or additional Microsoft sending permission are required for this release.

## 5. Human-only sending via SMTP

Use Nodemailer with authenticated SMTP submission and verified TLS. Provider-bound settings and setup steps are documented in [README.md](README.md). No SMTP service to run and no agent send tool.

- [x] Test authentication without sending mail. Use existing Pi Secrets credentials. Ask for fresh Microsoft `SMTP.Send` consent only through the explicit sending flow. Preserve IMAP-only connections.
- [x] Require the human-only **Send** permission (Admin), per-mailbox enablement and deliberate Send or Ctrl/⌘+Enter. Save and lock the reviewed revision, validate all addresses, and strip Bcc from the delivered MIME while retaining envelope recipients.
- [x] Keep rejected drafts editable. Record a durable submission marker before SMTP. Treat uncertain acceptance as **Delivery status unknown**, never automatically retry. Block partial recipient submission before sending DATA.
- [x] Support **Provider saves a copy** or **Pi saves a copy** with a Sent folder picker. After acceptance retry only filing or linked draft retirement, never SMTP. Chromium with an isolated TLS server verified editing an agent-created draft, sending one message, Bcc privacy, one Sent copy and retiring only its linked IMAP draft.
- [x] Authorized live trial: Domeneshop → Gmail, blind copy to Outlook; Gmail → Domeneshop reply. All three inboxes confirmed receipt. Both delivered copies lacked Bcc headers. Verified multipart alternatives, reply linkage and exactly one copy in each sender’s Sent folder. Domeneshop needed Pi filing (retained Bcc); Gmail filed automatically. No production test endpoint or automatic send path remains.
- [ ] Microsoft outbound live trial after account owner grants fresh SMTP consent. Mocked OAuth tests verify scope checks, consent, identity and rotation; real Outlook receipt does not establish outbound access.

## 6. Attachments, signatures and polish

Add file attachments, forwarding with attachment selection, per-account signatures and keyboard shortcuts. Prioritize attachments earlier if needed for the first usable release. Never silently drop an attachment. Keep any future agent sending or approval workflow a separate decision.

## Implementation map and checks

- **UI:** `web.tsx`, `reader.tsx`, `mail-layout.tsx`, `compose-pane.tsx`, `draft-edit.tsx`, `connect.tsx`, `mail.module.css`; keep the composer in its own component.
- **Shared/server:** `contract.ts`, `server.ts`, `worker.ts`, `sync.ts`, `folder-server.ts`, `microsoft.ts`. Keep draft storage, MIME construction and SMTP submission separate so drafting does not depend on SMTP.
- **Checks:** Add focused tests for recipients and threading, MIME round-trips, autosave during sync, stale revisions, permissions and send failure handling. Run `npm run check`, `npm test` and `npm run test:page` in the plugin directory. Use synthetic messages for automated tests and the two real providers for approved interoperability checks. Update `README.md` and `CHANGELOG.md` as each phase ships.
