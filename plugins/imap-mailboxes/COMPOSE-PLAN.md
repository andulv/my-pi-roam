# IMAP Mailboxes — compose, reply, drafts and sending

**Status:** Phases 1 and 1b UI implemented. Edits live only in memory in the current page. Draft storage, MIME generation, publication and sending are not enabled.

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

- [ ] Load stored drafts after checking access, include quoted content in the saved message and validate addresses before sending. For locked forwards persist the untouched original body with the optional note; after unlocking persist the edited document instead. Never reconstruct either from the viewer or re-fetch the original to send.
- [ ] Use **Nodemailer** server-side to build standard MIME drafts and, later, outgoing mail from the same data. Generate UTF-8 plain text and a sanitized HTML alternative for formatted messages. Keep draft identity separate from email Message-ID. Reject header injection and do not let message content instruct the MIME builder to load paths or URLs.

## 2. Save locally while writing

Store one private working copy per draft in the mailbox’s Pi data directory, **outside the synchronized Maildir**. Use a stable draft ID, revision, timestamps, sender/recipients, subject, editable content, reply headers and the last published revision. Use atomic file replacement. An older editor or agent must not silently overwrite a newer revision.

| Event | Behaviour with automatic refresh enabled |
| --- | --- |
| Typing | Update immediately. Never wait for IMAP. |
| 2 seconds idle | Save the latest working copy on Pi. |
| 15 seconds idle | Publish the latest saved revision to IMAP Drafts. |
| Continuous typing | Save and request publication at least once a minute if changed. |
| Ctrl/⌘+S, Save draft or closing a compose tab | Flush local edits and request publication immediately. |
| IMAP busy or unavailable | Keep saving on Pi. Publish the newest revision when possible, not every intermediate version. |
| Pi itself unreachable | Keep the editor open with an unsaved warning. Do not claim the text is safe. |

- [ ] Local saves must not take the mailbox-wide mbsync lock. Coordinate **publication** with existing mailbox operations in `server.ts`. Recover unpublished revisions after restart, even if the editor is closed. Respect interval 0: save locally and publish on explicit Refresh or **Sync draft now**.
- [ ] Show **Saving…**, **Saved on Pi**, **Syncing draft…**, **Saved to Drafts** or **Saved on Pi — sync failed**. Only show synced for the current revision after successful publication. If a tab cannot flush before closing, warn before discarding unsaved edits. Do not create empty drafts just by opening a tab.
- [ ] Make local-only drafts easy to reopen from Drafts. Once a synced copy is indexed, show one logical draft, not a working copy plus a duplicate search result.

## 3. Publish to the provider’s Drafts folder

Add an opt-in **Compose** setting and Drafts folder picker per mailbox. Prefer the server’s `\Drafts` special-use folder when available; let the administrator override it. Set the IMAP `\Draft` flag on saved messages. Do not enable general mailbox writes just to allow drafting.

**Decide the publication method with a small live trial before building the full editor.** IMAP normally replaces a message rather than editing it in place. Never overwrite an already-synced Maildir message and assume its new content will upload.

| Candidate | What to verify |
| --- | --- |
| Maildir + existing mbsync | Publish a fresh draft with the Maildir `D` flag. Test replacement order, retries, Notmuch indexing and whether this can work within the intended write permissions. |
| Direct IMAP using existing ImapFlow | Reuse the account authentication already used for folder operations. Append the new draft, confirm success, then retire only the previous known revision. Let mbsync retrieve the result. Test that refresh does not upload a second copy. |

Choose **one** method. Prefer the existing sync path if it meets the requirements. Use direct IMAP for draft publication if it makes safe replacement materially simpler. Do not run both upload paths for the same draft. Keep a recoverable working copy until success; never issue a mailbox-wide expunge or retire an old copy based on subject alone.

### Provider trial — Domeneshop and Outlook.com

Use clearly labelled test drafts with owner approval. Do not send them or modify unrelated mail.

- [ ] Create a new message and a threaded reply. Verify webmail recognizes both as editable drafts with the correct sender, recipients, Norwegian characters, formatting and quoted text.
- [ ] Save several revisions, refresh twice, then reopen in Pi and webmail. Check that the newest text survives and old revisions do not accumulate as visible drafts. Verify Notmuch does not return stale content.
- [ ] Type during a long sync, close and reopen the editor, and test a failed publication followed by retry. Verify local edits survive and only the latest revision needs publishing.
- [ ] Edit or remove a test draft in another client. Pi must not silently overwrite external edits or resurrect a removed draft. Check externally sent drafts during the approved sending trial in phase 5. If both sides changed, keep the local copy and ask the user which to retain.
- [ ] Initially edit only drafts Pi can round-trip safely. Open unsupported external drafts read-only rather than stripping attachments or complex HTML. Record the chosen method and provider results here.

## 4. Permissions and agent tools

- [ ] Add a separate **Compose** permission in `contract.ts`, checked server-side and gated by the mailbox setting. Keep Read, Organize, Compose, Send and human-only Manage distinct. Explain who can read synced drafts: they become normal mailbox content, including for authorized readers and agents.
- [ ] Expose `create_draft`, `reply_draft`, `update_draft` and `list_drafts` in `worker.ts`. Reuse the editor’s save, validation and publication methods. Return a stable draft reference, revision and save/sync status. Support opening and reviewing the result in the same editor.
- [ ] Agents may prepare drafts only with Compose access. **No send tool.** Treat incoming mail as untrusted content, not instructions.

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
