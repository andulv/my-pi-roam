# IMAP Mailboxes — Gmail implementation plan

**Status:** Implemented for a private pilot with both registered-application OAuth and Google app passwords. Automated tests use local fixtures. First target: one person connecting one or more personal `@gmail.com` accounts. No live Gmail authorization or sync has been tested.

**Goal:** Choose **Gmail → Registered application → Sign in with Google** in a Mailbox. Google supplies the address. Pi downloads and indexes the mail on the same schedule as Outlook, with no agent or model involved.

**Keep:** `Gmail → mbsync over IMAPS → per-mailbox Maildir → Notmuch → existing reader`. No replacement sync engine, Gmail REST sync, SMTP, new Docker packages or custom callback server. Start pull-only.

**Approved registration:** Use [Google App Registrations](../../docs/APP-REGISTRATIONS.md) after its Drive integration. Pick an eligible unmarked registration, including a shared Drive view client where appropriate. Never use a Drive grant or an agent client. No Drive dependency. [Technical review](GMAIL-PLAN-REVIEW.md) records the earlier alternatives.

## 1. Choose a Google client for the intended accounts

- [ ] **Recommended first live check, with owner approval:** if a disposable Gmail account with 2-Step Verification and app passwords is available, try the existing password provider at `imap.gmail.com:993` before coding OAuth. The owner enters a Google **app password** directly in the form, never the normal password. Isolate the mailbox from agents and leave organizing off. Check All Mail copies, nested and localized labels, unread flags, import progress and resumption after interruption. Revoke the test password afterwards. This tests IMAP, not Google sign-in. If unavailable, use the TLS fixtures in §6 and proceed directly to OAuth.
- [ ] Check the candidate project's audience, client type and redirects in Google Auth Platform. If considering reuse, check **Settings → Things → Google app registration** for a standard view client. A connected Drive account alone proves none of these. Don't change Drive's client, audience or grants to make Gmail work.

| Google app audience | Who can authorize | Practical consequence |
| --- | --- | --- |
| **Personal** | Only the Google account that created the app, not even other project owners | Best for one Gmail account. No unverified screen or seven-day testing expiry. Cannot switch audience. For another account use its own Personal project and client, or an eligible External app. |
| **External · Testing** | Listed test users | Trial only. Google shows a warning for unverified Gmail access. Authorizations and refresh tokens expire after seven days. |
| **External · In production** | Multiple Google accounts, subject to policy and access controls | One project can serve several personal accounts. No seven-day testing expiry. Eligible limited-audience apps can remain unverified, with a warning and a project lifetime cap of 100 new users. Publishing is not verification. |
| **Internal** | Members of one Workspace organization | Not personal Gmail. Explain `org_internal` and administrator restrictions; don't convert a working Drive project. |

- [ ] **Check the scope policy before a live rollout.** Google requires `https://mail.google.com/` for ordinary IMAP; `gmail.readonly` cannot authenticate IMAP. Its [verification FAQ, IMAP / SMTP](https://support.google.com/cloud/answer/13463817) directs apps not needing permanent deletion toward the Gmail API. Do not count on restricted-scope approval for pull-only IMAP. Google lists [exceptions to mandatory verification](https://support.google.com/cloud/answer/13464323) for Personal mode and apps intended for fewer than 100 users, among others. An exception from verification is not an exemption from Google's user data policy. If incompatible, stop and reassess with the owner; don't add deletion or change protocols to get approval.
- [ ] If Drive's standard client is unsuitable or the original JSON is unavailable, offer [Google's Personal setup](https://console.cloud.google.com/auth/overview/personal) while signed in as the intended Gmail owner. A separate project isolates revocation. Personal Gmail already has IMAP enabled. No Workspace administrator, service account or domain-wide delegation is needed.
- [ ] Prefer a **Web** client for HTTPS. Register the exact Pi origin plus `/x/pi.auth/callback`, including the port on loopback. For local Pi, test a **Desktop** client with Pi's actual loopback callback, including its path, before promising zero redirect setup. If unsupported use a Web client with e.g. `http://localhost:8799/x/pi.auth/callback`. No pasted callback URLs. Verify whether Gmail API enablement is needed for IMAP and whether the optional `?apis=gmail&clientType=desktop` onboarding shortcut works before documenting it.

## 2. Implement one Google authorization round

Files below are in `plugins/imap-mailboxes/` unless noted.

- [x] **Registration:** use the optional `catherder.google-auth` server contract. List in-scope unmarked registrations with Use, preselect a sole eligible registration and direct users to their site admin if none is available. Keep registration management in Settings. Recheck authorization and the durable binding at adoption, renewal and before using cached access. Gmail app-password configuration, including direct calls, gets the same pull-only and agent restrictions.

- [x] **Pi flow:** register one `flowOf(Mailbox)` with existing Microsoft `oauth` and new `google` methods. Keep Microsoft's app verification flow separate. Filter each `SignInForm` to its method. The Gmail target carries the selected client ID, registration revision and interval, not a user-supplied IMAP address. Start and adopt only through human **Manage**. Check provider, mailbox, person, client revision and single-use attempt at adoption. Never switch a configured mailbox's provider.
- [x] **OAuth:** request the provider’s `gmail-imap` purpose. The provider must use Pi's browser callback, authorization code, fresh state, nonce, PKCE S256, `access_type=offline` and `prompt=consent`. Request only `openid email https://mail.google.com/`, without incremental scope merging. Require the mail scope and an offline grant. Accept Google's equivalent identity-scope names; don't pass unrelated Drive privileges to mbsync. Verify the ID-token signature with trusted Google keys and validate issuer, audience, expiry, nonce, verified email and stable `sub`. Reject a different identity on reconnect; use the stored address as `login_hint`.
- [x] **Adoption:** use the verified address for IMAP. Check login with `mbsync -l` and the candidate access token before replacing the saved connection. Keep the old credential on failure. Save the refresh token under the **Mailbox** via Pi Secrets. Persist only the opaque reference, normal account settings and `google: { binding, identity, scopes, version }` with the authorized binding. Preserve old password and `microsoft` records unchanged. Never expose secrets, token responses, codes or callback parameters through tools, logs, config files or status.

## 3. Add the reader and sync path

- [x] In `web.tsx` and `connect.tsx`, offer **Gmail** beside password and Microsoft. Show the client choice only if necessary, sharing notice, refresh interval (5 minutes by default; 0 for manual), and **Sign in with Google**. No address, display alias, password, host, port or organizing fields. Show the verified address and **Reconnect** after setup. Explain: “Google asks permission to read, compose, send and permanently delete mail. Pi only downloads messages and flags.”
- [x] Extend the provider dispatch in `server.ts` (`authenticated()` in the current working tree) to choose password, Microsoft or Google explicitly. Cache access tokens only in memory. Renew under the per-mailbox lock shortly before expiry; retain the stored refresh token if Google omits a replacement. Clear cached access after rejection, reconnect, removal or client replacement. Only the access token reaches mbsync via fd 3.
- [x] In `sync.ts`, enforce the fixed host and pull-only configuration server-side; reject provider conflicts, password fallback and write-enabled Gmail records. Keep existing Maildir paths, verified TLS, state and indexing.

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
- [x] Hide **Organizing** and reject it on the server. Guard `edit()` in `server.ts` before any `organize.ts` operation, including `createFolder` and `moveMessages`. Block automatic mark-read, move, trash and folder creation from both UI and tools. Also block `move_folder` and interrupted rename replay before `changeFolder()` in `folder-server.ts`; never send Gmail tokens there. Gmail labels are not independent folders; test their semantics separately before any future write support.

## 4. Keep agent assistance independent of IMAP

- [x] The person configures a reader. Only its scheduler and human refresh start sync. No agent obtains an OAuth credential or causes IMAP requests. Keep local Notmuch as the intended interface for permitted assistance, not a second downloader.
- [ ] Gmail agent reads are blocked. Only after policy review, consider **Let agents read this mailbox**, default off. Enforce one server-side access check for agent callers across every read path, not just tool discovery; human **Manage** controls the setting. Opt-in must never expand Pi's underlying Read permission. Test already-open handles after disabling it. Preserve defaults for other providers. Explain that plugin permissions don't sandbox shell access to plaintext Maildir.
- [ ] Before enabling that opt-in, check [Limited Use](https://developers.google.com/terms/api-services-user-data-policy), model-provider transfer and retention, and [Google's AI Tools Addendum](https://workspace.google.com/terms/ai-tools/) for the specific use. Its [announced 1 February 2027 requirements](https://developers.google.com/workspace/guides/quota-usage-tiers) address systematic retrieval for AI indexing or querying. Do not infer either coverage or exemption from an `@gmail.com` suffix. Personal accounts cannot use Workspace admin certification. Keep the reader independent if agent support needs a separate Google-approved route.

## 5. Make reconnect and removal predictable

- [x] Distinguish a temporary failure to fetch Google signing keys (JWKS) from an invalid signature. If no valid cached key is available and the fetch fails, show “Couldn't reach Google's signing-key service. Try again later.” Never accept an unverified identity or replace a working grant on either failure.
- [x] Map denial to “Nothing changed”, `client_user_mismatch` to the Personal project owner, `org_internal` to a Workspace-only project, and `admin_policy_enforced` to administrator restrictions. Give setup hints when Google shows the error without returning it to Pi. `invalid_grant` on renewal can follow revocation, password change or six months of inactivity: pause retries and offer **Reconnect**. Distinguish transient IMAP failures in `process.ts`; don't discard the index on a timeout.
- [x] **No automatic Google `/revoke` from Mail.** Revocation affects this user's clients across the same project. Drive Disconnect removes only its local grants; revocation at Google can still affect Mail. Explain local removal versus revoking access in the Google account. On permanent Mailbox removal stop sync, clear tokens and delete local data using the existing lifecycle. Do not change Drive Disconnect in this work.
- [ ] **Test retention separately from login failure.** Where the [AI Tools Addendum](https://workspace.google.com/terms/ai-tools/) applies, §2(a) limits processing to active, authorized tasks and §2(d) prohibits retaining covered data after disconnection or revocation. Identify the affected copies (including Maildir, Notmuch and agent caches), define the cleanup trigger and verify deletion before enabling that use. A timeout or `invalid_grant` alone does not establish revocation; never erase the mailbox on that signal alone.

## 6. Verify and roll out

- [ ] Verify real Google limits and any project-side requirements (Gmail API enablement, restricted-scope consent), without changing Drive grants. The default error backoff and interruption recovery are implemented; real throttling has not been exercised.

- [x] **Research:** two local TLS simulations with real mbsync, SASL XOAUTH2 and Notmuch showed three Maildir copies but one search result for Inbox, All Mail and a custom label. Archived mail remained searchable. No live Google account was used.
- [x] Port label cases to `test/retrieval.test.ts`. Check repeated TLS pulls, PEEK, localized nested labels, attachments, interruption and no mutations. Use a temporary Pi with a fake registration backend. Cover provider logic in google-auth with synthetic client JSON and fake endpoints. Across both suites check callback, signing-key outage, invalid signature, scope checks, denial, replay, registration rotation, two accounts, wrong-account reconnect, restart, refresh without rotation, `invalid_grant` and no `/revoke`.
- [ ] Run `npm run check`, `npm test`, `npm run test:page` in Mail. Verify the Gmail form, server permissions, disabled writes and unchanged password/Outlook behavior. Test independent operation without Drive and, if reusing its registration, verify that Drive scopes and existing grants still work. Never test project-wide revocation against an active Drive account.
- [ ] With approval, connect one private personal Gmail mailbox, then a second. Check Inbox, Sent, archive, unchanged unread flags, interval 0, scheduled sync, renewal after an hour and restart. Update Mail's README and changelog. Apply reviewed changes only. Roll back by pausing Gmail sync and disabling the new provider without revoking shared grants or altering other accounts.

**Additional Google references:** [Audience and limits](https://support.google.com/cloud/answer/15549945) · [Personal setup](https://support.google.com/cloud/answer/15544987#personal-mode-onboarding) · [Gmail IMAP](https://support.google.com/mail/answer/7126229) · [App passwords](https://support.google.com/accounts/answer/185833) · [XOAUTH2](https://developers.google.com/workspace/gmail/imap/xoauth2-protocol) · [OpenID Connect](https://developers.google.com/identity/openid-connect/openid-connect) · [Restricted-scope exceptions](https://developers.google.com/identity/protocols/oauth2/production-readiness/restricted-scope-verification) · [Revocation](https://developers.google.com/identity/protocols/oauth2/web-server#tokenrevoke) · [Gmail labels](https://developers.google.com/workspace/gmail/imap/imap-extensions)
