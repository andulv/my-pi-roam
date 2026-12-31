# IMAP Mailboxes — Gmail implementation plan

**Status:** Implemented and deployed for a private pilot. The owner confirmed the first live Gmail connection using **Registered application → Google – Users** (Web, unmarked). This establishes that the initial OAuth and IMAP sign-in worked. It does not establish long-term renewal, a second account, or live app-password behavior.

**Goal:** Choose **Gmail → Registered application → Sign in with Google** in a Mailbox. Google supplies the address. Pi downloads and indexes the mail on the same schedule as Outlook, with no agent or model involved.

**Keep:** `Gmail → mbsync over IMAPS → per-mailbox Maildir → Notmuch → existing reader`. No replacement sync engine, Gmail REST sync, SMTP, new Docker packages or custom callback server. Start pull-only; allow the same optional organizing switch as other IMAP mailboxes.

**Approved registration:** Use [Google App Registrations](../../docs/APP-REGISTRATIONS.md) after its Drive integration. Pick an eligible unmarked registration, including a shared Drive view client where appropriate. Never use a Drive grant or an agent client. No Drive dependency. [Technical review](GMAIL-PLAN-REVIEW.md) records the earlier alternatives.

## 1. Choose a Google client for the intended accounts

- [ ] **Optional app-password pilot:** the owner can use a disposable account with 2-Step Verification and a Google app password. Enter the code only in the Mailbox form. Use a private mailbox, check sharing and revoke the test password afterwards. Both app-password and OAuth IMAP are already covered by the TLS fixtures in §6.
- [x] Verified the pilot project's External · Testing audience, listed test accounts, unmarked Web client and Pi callback addresses. Mail and Drive view may use the same registration, never each other’s grant.

| Google app audience | Who can authorize | Practical consequence |
| --- | --- | --- |
| **Personal** | Only the Google account that created the app, not even other project owners | Best for one Gmail account. No unverified screen or seven-day testing expiry. Cannot switch audience. For another account use its own Personal project and client, or an eligible External app. |
| **External · Testing** | Listed test users | Trial only. Google shows a warning for unverified Gmail access. Authorizations and refresh tokens expire after seven days. |
| **External · In production** | Multiple Google accounts, subject to policy and access controls | One project can serve several personal accounts. No seven-day testing expiry. Eligible limited-audience apps can remain unverified, with a warning and a project lifetime cap of 100 new users. Publishing is not verification. |
| **Internal** | Members of one Workspace organization | Not personal Gmail. Explain `org_internal` and administrator restrictions; don't convert a working Drive project. |

- [ ] **Check the scope policy before a live rollout.** Google requires `https://mail.google.com/` for ordinary IMAP; `gmail.readonly` cannot authenticate IMAP. Its [verification FAQ, IMAP / SMTP](https://support.google.com/cloud/answer/13463817) directs apps not needing permanent deletion toward the Gmail API. Do not count on restricted-scope approval for IMAP without permanent deletion. Google lists [exceptions to mandatory verification](https://support.google.com/cloud/answer/13464323) for Personal mode and apps intended for fewer than 100 users, among others. An exception from verification is not an exemption from Google's user data policy. If incompatible, stop and reassess with the owner; don't add deletion or change protocols to get approval.
- **Alternative, not needed for this pilot:** [Google Personal setup](https://console.cloud.google.com/auth/overview/personal) for the app creator. A separate project isolates Google-side revocation. No Workspace administrator or domain-wide delegation is needed for personal Gmail.
- [x] Web client: register the exact Pi origin plus `/x/pi.auth/callback`, including the port on loopback. No pasted callback URLs.
- [ ] Optional Desktop client: verify the actual Pi loopback callback with Google, including its path. Check the `?apis=gmail&clientType=desktop` onboarding shortcut before recommending it.

## 2. Implement one Google authorization round

Files below are in `plugins/imap-mailboxes/` unless noted.

- [x] **Registration:** use the optional `catherder.google-auth` server contract. List in-scope unmarked registrations with Use, preselect a sole eligible registration and direct users to their site admin if none is available. Keep registration management in Settings. Recheck authorization and the durable binding at adoption, renewal and before using cached access. Gmail app-password configuration, including direct calls, gets the same default read-only sync and optional organizing.

- [x] **Pi flow:** register one `flowOf(Mailbox)` with existing Microsoft `oauth` and new `google` methods. Keep Microsoft's app verification flow separate. Filter each `SignInForm` to its method. The Gmail target carries the selected client ID, registration revision and interval, not a user-supplied IMAP address. Start and adopt only through human **Manage**. Check provider, mailbox, person, client revision and single-use attempt at adoption. Never switch a configured mailbox's provider.
- [x] **OAuth:** request the provider’s `gmail-imap` purpose. The provider must use Pi's browser callback, authorization code, fresh state, nonce, PKCE S256, `access_type=offline` and `prompt=consent`. Request only `openid email https://mail.google.com/`, without incremental scope merging. Require the mail scope and an offline grant. Accept Google's equivalent identity-scope names; don't pass unrelated Drive privileges to mbsync. Verify the ID-token signature with trusted Google keys and validate issuer, audience, expiry, nonce, verified email and stable `sub`. Reject a different identity on reconnect; use the stored address as `login_hint`.
- [x] **Adoption:** use the verified address for IMAP. Check login with `mbsync -l` and the candidate access token before replacing the saved connection. Keep the old credential on failure. Save the refresh token under the **Mailbox** via Pi Secrets. Persist only the opaque reference, normal account settings and `google: { binding, identity, scopes, version }` with the authorized binding. Preserve old password and `microsoft` records unchanged. Never expose secrets, token responses, codes or callback parameters through tools, logs, config files or status.

## 3. Add the reader and sync path

- [x] Offer **Gmail** beside password and Microsoft. Explain registered applications and Google app passwords with a direct setup link. Always show the registration dropdown for OAuth, even if it has one or zero choices. Google supplies the verified address. Include a sharing notice, refresh interval (5 minutes by default; 0 for manual), full-scope warning and reconnect. No Gmail host, port or alias fields. Show the standard Organizing settings after the first successful sync.
- [x] Extend the provider dispatch in `server.ts` (`authenticated()` in the current working tree) to choose password, Microsoft or Google explicitly. Cache access tokens only in memory. Renew under the per-mailbox lock shortly before expiry; retain the stored refresh token if Google omits a replacement. Clear cached access after rejection, reconnect, removal or client replacement. Only the access token reaches mbsync via fd 3.
- [x] In `sync.ts`, enforce the fixed host and default pull-only configuration server-side; reject provider conflicts and password fallback. Keep existing Maildir paths, verified TLS, state and indexing.

```ini
# IMAP account
Host imap.gmail.com
Port 993
AuthMechs XOAUTH2
PassCmd "cat <&3"
TLSType IMAPS

# Channel
Patterns INBOX *
Sync Pull
Create Near
Remove None
ExpungeSolo Near
```

- [x] Include all IMAP-visible labels, including All Mail when visible, so archived messages remain searchable. Don't assume English folder names. Explain that import progress counts folder copies while Notmuch groups by Message-ID. Resume interrupted imports from existing mbsync state. Back off on bandwidth and connection limits; the published 2,500 MB/day download figure is for Workspace, not a guaranteed personal Gmail quota.
- [x] **Organizing:** supersedes the pilot’s blanket restriction. Use the existing mailbox switch, Organize permission, message selection, folder actions, three-second reader delay, manual/automatic scheduling and editor tools. After opt-in, sync flags and folder creation with `Sync Pull PushFlags` and `Create Both`. Keep `Remove None` and `ExpungeSolo Near`. No `PushNew`, `PushOld`, `PushGone` or remote expunge. Folder renames share the existing IMAP implementation and interrupted-operation reconciliation.
- [x] **Message moves:** folders on this server represent labels. Use the standard `UID MOVE` command instead of the independent-folder copy/upload/mark-deleted strategy. Match an unambiguous local source, map Maildir UIDs through isync state, verify UIDVALIDITY and Message-ID and require confirmation. Reject unsupported moves rather than letting the IMAP library emulate them with deletion and expunge. As for folder renames, this requires a connection; follow a sent operation with a refresh, never replay it on ambiguous failure.
- [x] **Automated checks:** verified TLS with both XOAUTH2 and PLAIN, label creation, read flags, moves and lost replies, wrong identity, changed folder validity, unsupported MOVE and no upload/expunge. Verify the default-off setting independently of the sign-in method.
- [x] **Live organizing (31 December 2026):** with owner approval, enabled organizing on the registered-application test mailbox. Used the ordinary agent tools to create a label and move one unread message from Inbox into it, then back. Each IMAP move was confirmed and followed by a successful refresh. The message remained in the localized All Mail folder; the original unread Message-IDs, folder totals and unread counts matched after restoration. The new label was empty. No message body was opened and no Trash or permanent-delete action was used.

## 4. Use the same agent permissions as other mailboxes

- [x] The person configures a reader. Only human managers choose whether to enable organizing. Agent reads do not trigger IMAP, and no agent receives a credential. Authorized edits can trigger IMAP operations. Keep local Notmuch as the intended interface for permitted assistance, not a second downloader.
- [x] **Access decision:** use the ordinary Mailbox **Read** permission and Notmuch tools for every provider, including both Gmail methods. No provider-specific block or additional switch. This supersedes the initial proposal to gate Gmail reads separately. Existing grants, including inherited access, apply. The setup page explains sharing. Tests cover an already-open agent handle, removal of Read, no IMAP requests from reads and editor writes only with mailbox opt-in. Pi permissions do not sandbox shell access to plaintext Maildir.
- [ ] **Policy review remains open.** Before using indexed Gmail data with a model, assess [Limited Use](https://developers.google.com/terms/api-services-user-data-policy), model-provider transfer and retention and [Google's AI Tools Addendum](https://workspace.google.com/terms/ai-tools/) for that use. Its [announced 1 February 2027 requirements](https://developers.google.com/workspace/guides/quota-usage-tiers) address systematic retrieval for AI indexing or querying. Neither local indexing nor a personal address establishes an exemption. Restrict sharing if needed; ordinary Pi permission is not Google policy approval.

## 5. Make reconnect and removal predictable

- [x] Distinguish a temporary failure to fetch Google signing keys (JWKS) from an invalid signature. If no valid cached key is available and the fetch fails, show “Couldn't reach Google's signing-key service. Try again later.” Never accept an unverified identity or replace a working grant on either failure.
- [x] Map denial to “Nothing changed”, `client_user_mismatch` to the Personal project owner, `org_internal` to a Workspace-only project, and `admin_policy_enforced` to administrator restrictions. Give setup hints when Google shows the error without returning it to Pi. `invalid_grant` on renewal can follow revocation, password change or six months of inactivity: pause retries and offer **Reconnect**. Distinguish transient IMAP failures in `process.ts`; don't discard the index on a timeout.
- [x] **No automatic Google `/revoke` from Mail.** Revocation affects this user's clients across the same project. Drive Disconnect removes only its local grants; revocation at Google can still affect Mail. Explain local removal versus revoking access in the Google account. On permanent Mailbox removal stop sync, clear tokens and delete local data using the existing lifecycle. Do not change Drive Disconnect in this work.
- [ ] **Test retention separately from login failure.** Where the [AI Tools Addendum](https://workspace.google.com/terms/ai-tools/) applies, §2(a) limits processing to active, authorized tasks and §2(d) prohibits retaining covered data after disconnection or revocation. Identify the affected copies (including Maildir, Notmuch and agent caches), define the cleanup trigger and verify deletion before enabling that use. A timeout or `invalid_grant` alone does not establish revocation; never erase the mailbox on that signal alone.

## 6. Verify and roll out

- [x] **Live pilot:** one registered-application connection using **Google – Users** confirmed by the owner. Mail checks the candidate with `mbsync -l` before adopting it. No Google Cloud changes were made for this pilot.
- [x] **Errors:** distinguish an IMAP rejection during setup from a saved connection needing attention. Explain Gmail download and connection limits, give the correct retry action and never show raw server responses. Synthetic tests cover the retry delay and index availability.
- [ ] Check real-world throttling if encountered. The Gmail API was disabled when inspected before the pilot; do not infer a general API enablement rule from this one connection.

- [x] **Research:** two local TLS simulations with real mbsync, SASL XOAUTH2 and Notmuch showed three Maildir copies but one search result for Inbox, All Mail and a custom label. Archived mail remained searchable. No live Google account was used.
- [x] Port label cases to `test/retrieval.test.ts`. Check repeated TLS pulls, PEEK, localized nested labels, attachments, interruption and no mutations by default. Use a temporary Pi with a fake registration backend. Cover provider logic in google-auth with synthetic client JSON and fake endpoints. Across both suites check callback, signing-key outage, invalid signature, scope checks, denial, replay, registration rotation, two accounts, wrong-account reconnect, restart, refresh without rotation, `invalid_grant` and no `/revoke`.
- [x] Run `npm run check`, `npm test`, `npm run test:page` and `npm run test:browser` in Mail. Verify setup, agent reads with permission, blocked writes before opt-in, existing password/Outlook behavior and operation without Drive or a running Google provider for app passwords.
- [ ] Verify Sent, interval 0 and periodic refresh separately from edit-triggered refresh. Test Trash and folder renames on disposable material before claiming live coverage. Confirm automatic token renewal after an hour and continued sync after a Pi restart.
- [ ] With owner approval, connect a second Gmail account and confirm isolation. Check that Drive still works independently, with no extra scopes on the Gmail grant.
- [ ] Verify External · Testing’s seven-day expiry and reconnect. If testing Google-side revocation, use an isolated test project and account, **never** an active Drive project. For local rollback, set the refresh interval to 0 or remove the test mailbox without revoking the shared client.

**Additional Google references:** [Audience and limits](https://support.google.com/cloud/answer/15549945) · [Personal setup](https://support.google.com/cloud/answer/15544987#personal-mode-onboarding) · [Gmail IMAP](https://support.google.com/mail/answer/7126229) · [App passwords](https://support.google.com/accounts/answer/185833) · [XOAUTH2](https://developers.google.com/workspace/gmail/imap/xoauth2-protocol) · [OpenID Connect](https://developers.google.com/identity/openid-connect/openid-connect) · [Restricted-scope exceptions](https://developers.google.com/identity/protocols/oauth2/production-readiness/restricted-scope-verification) · [Revocation](https://developers.google.com/identity/protocols/oauth2/web-server#tokenrevoke) · [Gmail labels](https://developers.google.com/workspace/gmail/imap/imap-extensions)
