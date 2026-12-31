# Review of GMAIL-PLAN.md (Google authentication, simplifications)

Reviewer: research session, 31 December 2026. Read `GMAIL-PLAN.md`, `plugins/google-drive/{oauth,server,connect,services,contract}.ts`, `plugins/imap-mailboxes/{server,microsoft-server,microsoft,sync,process,contract,connect}.ts/x`, Pi's `plugins/auth/*` and `docs/target-api.md` §7, and Google's current documentation (links at the end). No live Google sign-in was made. This is a review for the agent in the "mailbox plugin - gmail" session.

## 1. Verdict

The plan is technically sound on the wire: SASL XOAUTH2 with `https://mail.google.com/` is the only documented IMAP scope, the mbsync configuration is the same one that already works for the two Microsoft mailboxes on this Pi, and the Pi `pi.auth` flow (state, PKCE, one-round return on Pi's own callback, `saveSignInCredential`, vault under the Mailbox) is the right plumbing.

Two things should change before coding:

1. **Audience guidance is wrong on one row and incomplete on others.** Google's own FAQ says an IMAP app that does not permanently delete mail should *not* be verified for `https://mail.google.com/` and must migrate to the Gmail API. A pull-only IMAP client should therefore not count on verification (Google's "When is verification not needed" lists the cases that run without it: Personal mode, limited audience under 100 users, development/testing, internal); "External, In production" is the limited-audience unverified path (warning screen, 100-user lifetime cap), not a preferred one. Personal mode is strictly one Google account (the project creator), so "one or more personal Gmail accounts" needs one project + client per account, or an External project.
2. **Reuse of Drive's client through a cross-plugin registry is the most expensive part of the plan for the least gain.** Give Mail its own small Google client registration (as it already has "Microsoft Mail sign-in"), accept a Desktop or Web client JSON, and let the owner reuse the same Google Cloud project or a separate one. That removes the registry contract, the optional-dependency matrix and the "Mail alone" test, and it is also what makes per-account Personal-mode clients possible.

For the mailbox owner the sign-in can be one button with no typed address, no display address, no host/port and no organizing section.

## 2. What the plan gets right (checked against Google's documentation)

| Plan statement | Status | Source |
| --- | --- | --- |
| XOAUTH2 over IMAPS with `https://mail.google.com/`; Google's IMAP scope grants full access incl. send and permanent delete | Correct. "The scope for IMAP, POP, and SMTP access is https://mail.google.com/." The consent screen will say "Read, compose, send, and permanently delete all your email". Pull-only is enforced by Mail, not the scope. | XOAUTH2 doc |
| `https://mail.google.com/` is a **restricted** scope ("includes any usage of IMAP, SMTP, and POP3 protocols"); `gmail.readonly` is not usable for IMAP | Correct. All Gmail scopes are restricted; the IMAP one is `mail.google.com/` alone. Do not plan on a narrower scope. | Restricted Scopes list |
| External / Testing: add test users, refresh tokens expire after 7 days | Correct (unless only openid/email/profile are requested). | OAuth 2.0 doc, "Refresh token expiration" |
| Personal: only for the creating account, no 7-day limit, no unverified screen, no verification, cannot become External | Correct. Google adds: "Other Google Accounts, even if added as Owners or Editors on the same Google Cloud project, cannot authorize the app." | Get started with the Google Auth Platform |
| Never use the client marked "Use this client for an AI-powered agent" for Mail | Correct, and it is Google's rule, not a preference: an app with human features and agent workflows "must create and maintain separate OAuth 2.0 client IDs for each workflow". The mark itself grants nothing. | Manage OAuth Clients |
| Disconnect in Drive can kill Gmail's grant in the same project | Correct: "Revocation removes all OAuth 2.0 scopes previously granted to a project, invalidating any issued access or refresh tokens for all clients registered under that project." | Web Server OAuth, "Token revocation" |
| PKCE (S256), `access_type=offline`, `prompt=consent`, state, fresh round per mailbox, no `include_granted_scopes` | Correct; matches `google-drive/oauth.ts`. Without `include_granted_scopes` the token's `scope` is what this round requested and the user granted (Google's "combined authorization" across clients only happens with incremental authorization, which is also "not supported for installed apps"). | Web Server OAuth, Native App doc |
| Store refresh token in Pi Secrets under the Mailbox, access tokens in memory, token to mbsync over fd 3 | Correct; same as the Microsoft path (`renew` in `microsoft-server.ts`, `PassCmd "cat <&3"`). |
| Password change, explicit revocation and 6 months of non-use end a grant → "Reconnect", not retry loops | Correct. Google lists: user revoked, token unused for six months, **password changed while the grant has Gmail scopes**, too many live tokens, time-based access expired, `admin_policy_enforced` (Workspace). | OAuth 2.0 doc, "Refresh token expiration" |

## 3. Where the plan is wrong or misleading

### 3.1 Verification is not to be relied on for a pull-only IMAP client; fix the audience table

Google's OAuth verification FAQ, section "IMAP / SMTP":

> "If your app uses IMAP protocol or joint IMAP/SMTP protocols, note that the https://mail.google.com/ scope should only be requested if your application also needs to immediately and permanently delete threads and messages, bypassing Trash; all other actions can be performed with less permissive scopes. If your app does not do this, you will need to migrate to the Gmail API and request less permissive scopes."

(The Gmail API policy page does list "email clients" and "applications that automatically backup email" as approved use cases, so a reviewer *might* accept a read-only client, but the FAQ's minimum-scope position is the one to plan around, as a go/no-go check before a live rollout, not as something to route around.) Consequences, per Google's "When is verification not needed" (https://support.google.com/cloud/answer/13464323):

- "External, In production" without verification is Google's **Limited Audience** case: "fewer than 100 users … can continue using the app without going through verification (users will be allowed to click through 'unverified app' warning screens during sign-in). Such apps will need to complete a verification, if they want to grow their user base beyond 100." That is fine for a personal Pi with a handful of accounts and has no 7-day expiry, so it is a legitimate option for *several personal accounts*. Say so; do not write "check restricted-scope requirements before changing Data Access" as if verification were a step on the way.
- Testing is **Development/Testing/Staging**: "subject to the unverified app screen and the 100-user cap … removed only after an app has been successfully verified" — so test users do see the warning. Personal mode and Internal use show no warning.
- Declaring the scope on the Data Access page is hygiene (and what the consent screen reads), not a precondition for an unverified app.

### 3.2 Personal mode is exactly one account; plan for several clients or steer to External

The plan's primary use case is "one person connecting one or more personal @gmail.com accounts". With Personal mode, the second account cannot authorize the first account's app, and the choice is one-time. So either:

- the Mail registration holds **several** Google clients (each Personal project contributes one; each mailbox remembers the client ID it used, which the plan already wants: "retain the selected client ID per mailbox"), or
- the owner uses one **External** project (Testing for a trial, In production unverified for a small number of accounts).

A single Pi-wide `view` slot (the plan's reuse) only covers the second form.

### 3.3 Missing row: Workspace (Internal) accounts

This Pi's Drive account is `anders@omnishop.no`, a Workspace account. An **Internal** project refuses any address outside the organization (`org_internal`), and Workspace administrators may have to allow restricted Gmail scopes ("Control which third-party and internal apps access Google Workspace data"; the token error is `admin_policy_enforced`). Personal Gmail needs none of this, but the setup UI should map these errors to advice because a Pi owner will try the Drive project first. On this Pi, Drive's "view" client is optional and may not exist at all, so the premise "reuse the standard client configured for the Drive view" is weak here.

### 3.4 ID-token signature verification is unnecessary

The ID token is received from `https://oauth2.googleapis.com/token` over TLS in the code exchange, never from a browser; `google-drive/oauth.ts` says exactly this. Decode the claims and check `aud`, `iss`, `exp`, `nonce`, `email_verified` and read `sub`; a JWKS fetch and signature check adds a network dependency and code for no assurance. (The Microsoft plugin verifies because it was written that way, not because the token comes from a less trusted channel.)

### 3.5 Do not hard-reject "unexpected Drive access"

Check that `https://mail.google.com/` is in the granted `scope`. If Google ever returns more, a token with extra scopes cannot make Mail do anything: Mail only speaks IMAP with it. Rejecting would block the mailbox owner for a non-reason; make it a note in the log. Test the same-account-both-products case anyway, as the plan says.

### 3.6 Gmail API enablement (verify)

Google's own flows enable the API a scope belongs to before a client requests the scope; the Personal onboarding page has an `apis=` parameter precisely for that. Add "enable the Gmail API in the project" to the setup steps and test whether `https://console.cloud.google.com/auth/overview/personal?apis=gmail&clientType=desktop` enables it automatically (Drive's link uses `apis=ws,wsmcp,tasksmcp`). If it does, the Pi owner's setup is one prefilled link, one click, one JSON download.

### 3.7 Section 4 conflates two policy regimes

The Workspace AI Tools Addendum is **not** explicitly limited to Workspace accounts, so do not infer coverage or exemption from an `@gmail.com` suffix. The Addendum (workspace.google.com/terms/ai-tools/, last modified 21 December 2026) scopes by API and service, not by end-user account type: it "supplements the Google APIs Terms of Service (the 'API Terms'), which govern use of the Google Workspace Application Programming Interfaces ('GWS APIs')"; a "GWS Service" is a "Core Service" or "Other Service" listed in the Workspace terms' user-features page; it applies "If you use or authorize any GWS Access Tool to access or interact with any GWS Access Point", where a GWS Access Point is "a GWS API, connector, proxy, command line interface, or third-party service" connected to a GWS Service and a GWS Access Tool is "any AI Agent, AI Harness, software, application, AI model, service employing an AI model, or other tool". Requirement 1: a GWS Access Tool "must use a Google MCP where the GWS Access Tool is or is driven by an AI Agent, an AI Harness or an AI model, or systematically retrieves user data for indexing, embedding, or querying by an AI model", except a tool certified by a Workspace administrator for internal use. 2(a): store and process user data only "to fulfill active, user-authorized tasks"; 2(d): no retention of user data after the tool is disconnected or its access revoked. The Google API Services User Data Policy (Limited Use) applies to every app regardless of verification ("All apps that integrate with Google APIs are required to comply with Google's API Services User Data Policy regardless of whether they have been verified" — "When is verification not needed"). The plan's shape is right: one per-mailbox "Let agents read" setting default off for Gmail, and the policy review kept separate from the setting. Also note the Limited Use text about "building databases … permanent copies": the README already says the Maildir is a plaintext mirror; keep saying so, and define retention after disconnection (Addendum 2(d)).

## 4. Simplifications

### 4.1 For the Pi owner: Mail owns a Google client registration (no cross-plugin registry)

Mirror the Microsoft pattern: a seeded Global thing **"Google Mail sign-in"** (`catherder.imap_mailboxes__google`) with `setClient({ file })`, the secret in Pi Secrets under that thing, non-secret `{ id, web }` in a `mailPlugin.local` store. Accept any Google client JSON (`web` or `installed`). Offer a prefilled Personal-mode link (no agent mark) and, for a Pi on a public https origin, the Web client with Pi's callback `https://<host>/x/pi.auth/callback`; on `http://localhost` a **Desktop app** client needs no redirect registration at all (Drive's `alone()` already returns to Pi's callback for installed clients on loopback pages).

Why this is simpler than §2 of the plan:

- No versioned registry contribution, no published cross-plugin contract, no optional import of Drive's contract, no "with both plugins installed and with Mail alone" matrix (Pi reports a contribution to an absent app's registry as `registry_undeclared` and ignores it; reading one that is not declared is not a supported shape). Two plugins stay independently releasable.
- The owner may reuse the same Google Cloud project as Drive (new client, same project) or create a dedicated project. A dedicated project is now my recommendation for the primary use case, because it also removes §5's shared-revocation problem: Drive's Disconnect cannot kill Gmail's grant in another project.
- Several clients are possible when each Personal-mode account brings its own (3.2). Keep it to a list with "add a client"; the mailbox picks the only one automatically.
- No verification round is needed before the first mailbox sign-in (Microsoft has one because the Entra admin is often not the mailbox owner; for Google a failed first sign-in gives a clear error).

Keep: scopes `openid email https://mail.google.com/` only; the client's ID and type shown in Settings; a warning when a Web client's `redirect_uris` does not contain the current origin's `/x/pi.auth/callback`.

### 4.2 For the mailbox owner: one button, no typing

- No "sign-in address" field (Google returns the address; `sub` is the identity). On Reconnect pass `login_hint` of the stored address so the chooser opens on the right account. Drop the optional display address.
- No host/port (fixed `imap.gmail.com:993`), no organizing section, no "Microsoft grants full IMAP access" text; instead one sentence: "Google will ask permission to read, send and delete your mail; Pi only downloads messages and flags."
- The consent screen's account chooser already lets the person pick the right account while signed in to Drive; no UI needed for that.
- Errors in the person's words: `access_denied` (nothing changed), `org_internal` (Workspace-only project; use an External or Personal project), "another account" (Personal project of a different account: `client_user_mismatch`, shown by Google's page, so put the hint under "Doesn't work?"), `invalid_grant` on renewal (expired, revoked or password changed → Reconnect), `admin_policy_enforced` (Workspace admin must allow restricted scopes).

### 4.3 For the implementer: copy the Microsoft shape, not Drive's machinery

- `google.ts` (≈ `microsoft.ts`): `signIn(client, interaction)` doing one PKCE round (≈ 100 lines from `google-drive/oauth.ts`'s `begin()`/`alone()` without the two-round `inOneGo`), `renew(client, refresh)`, claim checks; no `revoke` (see 4.5).
- `google-server.ts` (≈ `microsoft-server.ts`): `GoogleApp` thing, `clientNow`, `connection(thing, caller)` with `start`/`finish`, and `renew`. Account record: `gmail: { client: <client id>, sub }`.
- In `server.ts`, extend `authenticated()` (the dispatch the current tree has for password vs. Microsoft; it did not exist when this review started) with a Google branch that renews through `renew()` in `google-server.ts`; everything else (locks, cache in `tokens`, `PassCmd`) is shared already. The write paths that must refuse Gmail records are `edit()` in `server.ts` and `folder-server.ts` (`changeFolder`, `interruptedMove`).
- `flowOf(Mailbox)` gets a second method `{ method: "google", label: "Sign in with Google", browser: true }` with a distinct target key `gmail`; `startSignIn` dispatches by target and `finishSignIn` adopts with `binding: "thing"` exactly as Microsoft does. `SignInForm` is given `methods={["google"]}`.
- Tests: extend `test/microsoft.test.ts`'s pattern with a fake `oauth2.googleapis.com` (a stand-in token endpoint, an ID token with `sub`/`email`, a `scope` with and without `mail.google.com`), a Desktop and a Web client JSON, a second mailbox on another account, renewal after restart, `invalid_grant` → reconnect, and no call to `/revoke`.

### 4.4 De-risk the sync half now, without OAuth: an App Password pilot

A consumer Gmail account with 2-Step Verification can issue an App Password, and the **existing password provider connects to `imap.gmail.com:993` with it today**. Before writing OAuth code, use a throwaway Gmail account with an App Password to validate everything Gmail-specific on the sync side: `[Gmail]/All Mail` duplicates and Notmuch grouping, label folders (nested, localized names), first-import time against Gmail's IMAP bandwidth limit (2,500 MB/day download), the one-hour mbsync timeout and resumption, flag behaviour with `Sync Pull`, and the XOAUTH2-vs-LOGIN error texts. This separates the two risks (Gmail IMAP behaviour vs. Google OAuth) and gives the OAuth work a known-good baseline. Mention the App Password path in the README as the no-setup alternative for personal accounts, with the caveat that it is a weaker credential (no consent screen, never expires, full access, one per account) and Google keeps narrowing where app passwords work.

### 4.5 Never call Google's revoke endpoint from Mail

Because revocation is project-wide, a "Disconnect" in Mail must be local removal only (delete the vault token and the account record; keep or delete the Maildir as the person chooses). When replacing a refresh token on Reconnect, do not revoke the old one either. If the project is shared with Drive, Drive's existing Disconnect will end the Gmail grant too; the plan's warning is the right handling, and a dedicated project (4.1) avoids it.

### 4.6 Organizing and agent access

- Disabling organizing for Gmail is right: a Maildir move is APPEND + `\Deleted`, which in Gmail creates a new message instead of changing a label. A future `UID MOVE` path could do real label changes; not now.
- For agent access, a per-mailbox "Let agents read this mailbox" setting (Manage, default off for Gmail, unchanged for existing providers) is simpler to reason about than server-side provider checks scattered over `run`/`list`/`openMail`/`download`, and it is useful beyond Gmail. Decide the default per 3.7. (The agreed plan keeps a server-side check for agent callers behind the setting; that is the safer shape.)

## 5. Revised setup matrix

| Google project audience | Who can connect | Token lifetime | Screen the person sees | Fit |
| --- | --- | --- | --- | --- |
| **Personal** (created from the Gmail account itself) | that one account | until revoked / password change / 6 months idle | normal consent | Best for one personal account; one project + client per extra account |
| External · Testing | listed test users | **7 days** | consent, then the unverified-app screen too ("Development/Testing/Staging apps … subject to the unverified app screen and the 100-user cap") | trial only |
| External · In production (unverified) | any Google account, 100 users per project lifetime | long-lived | "Google hasn't verified this app" → Advanced | several personal accounts; do not rely on verification for pull-only IMAP (3.1) |
| Internal | accounts of one Workspace organization | long-lived | consent; restricted scopes may need admin allowance | Workspace mailboxes only; never `@gmail.com` |

## 6. Small technical notes for the implementation

- The XOAUTH2 SASL module is already installed on this Pi (two Microsoft mailboxes run on it); Gmail needs no new package.
- Pass the account's `email` claim (lower-cased) as IMAP `User`; require `email_verified === true` for `@gmail.com`; store `sub` as identity and reject a Reconnect whose `sub` differs.
- Google access tokens live about an hour; renew 60 s early as Drive does, under the existing per-mailbox lock; keep the old refresh token if Google returns none.
- `Patterns INBOX *` on Gmail pulls `[Gmail]/All Mail`, `[Gmail]/Spam`, `[Gmail]/Trash` and every label, so each message is stored 2–3 times and a large mailbox can exceed Gmail's daily bandwidth; keep the import-progress text the plan already wants and allow the person to pause by setting the interval to 0.
- `process.ts`: add Google branches to `imapFailure`: `invalid_grant`/`invalid_user`/`Invalid credentials` → "Google ended the sign-in; Reconnect in Settings"; `ALERT`/`Too many simultaneous connections`/bandwidth → back off.
- Keep the Google consent text and the "Pi only downloads" sentence next to the button; the permission's wording ("Read, compose, send, and permanently delete all your email") is the main source of hesitation.

## 7. Suggested v1, in order

1. App-password pilot of the sync half on a throwaway Gmail (4.4); fix anything Gmail-specific in `sync.ts`/`process.ts`.
2. `google.ts` + `google-server.ts` + `GoogleApp` thing; Desktop and Web JSON; prefilled Personal link; no verification round.
3. Mailbox UI: provider choice (Password · Microsoft · Gmail), one-button sign-in with `login_hint` on Reconnect, no address/host/organizing fields for Gmail.
4. Token cache and renewal through the provider hook; `invalid_grant` → status "expired" with Reconnect; never revoke at Google.
5. Tests with a fake token endpoint (4.3), then the live pilot on one account (Personal), then a second account (second Personal client or an External project).
6. README: the matrix in §5, the consent wording, the plaintext-mirror note, the Drive-revocation caveat when the project is shared.

## Sources

- Get started with the Google Auth Platform (Audience, Personal Mode, Quick setup for personal use): https://support.google.com/cloud/answer/15544987
- Manage OAuth Clients (client types, redirect URI rules, "Configure OAuth Clients for AI Agents"): https://support.google.com/cloud/answer/15549257
- OAuth 2.0 authentication for IMAP, POP, and SMTP (the scope): https://developers.google.com/workspace/gmail/imap/xoauth2-protocol
- OAuth App Verification FAQ (Restricted Scopes list; "IMAP / SMTP"; Limited Use and AI): https://support.google.com/cloud/answer/13464325 and https://support.google.com/cloud/answer/13463817
- Restricted scope verification (exceptions: personal use, testing, internal): https://developers.google.com/identity/protocols/oauth2/production-readiness/restricted-scope-verification
- Gmail API policy (approved use cases, Limited Use): https://developers.google.com/workspace/gmail/api/policy
- OAuth 2.0 for Web Server Applications (refresh tokens, incremental authorization, "Token revocation" Key Point): https://developers.google.com/identity/protocols/oauth2/web-server
- OAuth 2.0 for Mobile & Desktop Apps (loopback redirects; no incremental authorization for installed apps): https://developers.google.com/identity/protocols/oauth2/native-app
- Refresh token expiration (7-day Testing, password change, limits): https://developers.google.com/identity/protocols/oauth2
