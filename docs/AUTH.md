# Authentication in CatHerder plugins: Microsoft and Google

> Baseline before the Google registration refactor. [Approved architecture](APP-REGISTRATIONS.md) supersedes the Google registration, setup and revocation descriptions below: shared Google app registrations, no legacy migration, and Disconnect local to one Drive account.

How the **IMAP Mailboxes** and **Google Drive** plugins identify Pi at Microsoft and Google, which Pi things hold what, what happens when a person signs in, and every way Google allows mail (and Drive) to be reached. Written 31 December 2026 from the code in `plugins/imap-mailboxes` and `plugins/google-drive`, Pi's `pi.auth` plugin, and the providers' documentation (§9). The Gmail part describes the agreed plan (`plugins/imap-mailboxes/GMAIL-PLAN.md`), which is not implemented yet; the Microsoft and Drive parts describe what runs today.

## 1. Two layers, kept apart

| Layer | What it is | Where it lives | Who touches it |
| --- | --- | --- | --- |
| **App registration** | Pi's own identity at the provider: a client ID and client secret (Microsoft: an Entra *application registration*; Google: a Cloud *project* containing one or more *OAuth clients*). Contains no user data. | One **Global** configuration thing per plugin, created (seeded) by the plugin; the secret in Pi Secrets under that thing. | Pi administrators (the thing's Manage tick). |
| **User grant** | One person's consent that Pi may act as them: a long-lived **refresh token** (vault) and short-lived **access tokens** (server memory). | Under the thing that uses it: a **Mailbox**, or a **Google account**. | The person who signed in, through that thing's sign-in form; an admin of the thing can disconnect it. |

A registration alone gives nobody access. Access exists only where a person signed in, and it lives with the thing they signed in to, so *where that thing is made* decides who in Pi gets the data (Global: every session; a project: that project; a private place: the people given a role there).

## 2. The Pi things involved

| Thing (name in Settings) | Kind | Plugin | Made | Holds | Ticks |
| --- | --- | --- | --- | --- | --- |
| **Microsoft Mail sign-in** | `catherder__imap_mailboxes__microsoft` | IMAP Mailboxes | Global, seeded, once per Pi | One Entra app: client ID + client secret (secret in the vault) | read (client ID); manage (verify and save the app) |
| **Mailbox** | `catherder__imap_mailboxes__mailbox` | IMAP Mailboxes | anywhere, one per mail account | One account's connection — a password, a Microsoft grant, or (planned) a Google grant — plus its own Maildir and Notmuch index | read (search, open, download); organize (move, trash, folders, mark read); manage (configure, sign in, refresh) |
| **Google sign-in** | `catherder__google_drive__client` | Google Drive | Global, seeded, once per Pi | Up to two Google clients of one project: the one for **agents** and the one for the Drive **view** (secrets in the vault) | read (client IDs); manage (enter or replace a client) |
| **Google account** | `catherder__google_drive__account` | Google Drive | anywhere, one per Google account | That account's grants: what agents have (the scopes ticked) and, where the view has a client, the view's own grant | read (browse, find); write (create, change, upload); manage (connect, add access, disconnect) |
| **Google Mail sign-in** (planned) | IMAP Mailboxes | IMAP Mailboxes | Global, seeded | Mail's own Google client(s): a Desktop or Web client JSON, possibly another client of the same project | read; manage (import a client) |

Notes:

- "Installs a thing" means the plugin *seeds* one Global configuration thing with a fixed name, and *offers* the other kinds for people to make where they should apply.
- The Drive **Google account** thing is a connected account, not only a viewer: its page is the Drive browser, and agents on its path get its tools. The Mailbox thing is likewise one account's mailbox, with its own local copy of the mail.
- Mail will own its Google registration rather than read Drive's. The two plugins may use the same Google project; what is duplicated is the client JSON in Pi's vault, not the registration at Google. A grant is per client, so a person who has Drive connected signs in once more for mail.

## 3. What happens when a person connects

Both plugins use Pi's shared sign-in machinery (`pi.auth`): the form, the attempt, the browser return and the one-time hand-over to the vault. The provider-specific code sits in each plugin.

1. A human with **Manage** on the thing presses **Sign in with Microsoft/Google**. The server starts a sign-in *attempt* for that person, bound to the flow, the thing and what inside the thing it is for. One attempt per person at a time; it may take ten minutes; leaving the form cancels it.
2. The server builds the provider's authorization request: client ID, a random `state`, a PKCE challenge (S256), a nonce, the scopes, and Pi's own callback address — `/x/pi.auth/callback` on the origin the page was opened from (a loopback `http://localhost:<port>` page, or an `https://` host). The browser opens it.
3. The person signs in at the provider and consents. The browser is sent back to Pi's callback with a one-time **code**. Where the provider cannot return to Pi by itself (no registered address), the person pastes the address the browser ended on.
4. The server exchanges the code at the provider's token endpoint, over TLS, with the client secret and the PKCE verifier, and receives an **access token**, a **refresh token** and an **ID token**. Microsoft checks the signed ID token (issuer, audience, expiry, nonce) and binds the mailbox to tenant + object ID. Drive today reads only the `email` claim of the ID token Google returned (no nonce or `sub` check); the Gmail plan binds to the stable `sub` (and the verified address). A reconnect as a different account is refused.
5. The attempt's result is *adopted* once, by the person who signed in, for that flow and thing. The refresh token goes to Pi Secrets under the thing; only an opaque vault reference and non-secret settings are stored on the thing. Access tokens stay in server memory and are renewed shortly before they expire, under the thing's lock.
6. For mail, the access token is the IMAP password: mbsync authenticates with SASL **XOAUTH2** (`AuthMechs XOAUTH2`) and receives the token over a private inherited file descriptor (`PassCmd "cat <&3"`), never through argv, a file or an environment variable. The IMAP process never sees the refresh token or the client secret.
7. For a password, the login is checked with a folder listing (`mbsync -l`) before a saved connection is replaced; a failed check leaves the old connection and the local mail intact. A Microsoft sign-in is adopted without that check today (its first sync is the check); the Gmail plan checks the login with the candidate access token before committing.

What differs in practice between the two providers:

| | Microsoft | Google |
| --- | --- | --- |
| Registration unit | one application = one client ID | one project = several clients |
| Client secret | a *value* with an expiry (at most 24 months); rotate before it ends | shown once at creation; no expiry; rotate on disclosure (two secrets at a time) |
| Refresh token on renewal | replaced by a new one each time; Mail stores it | usually none returned; the stored one stays |
| Grant dies when | revoked, or the refresh token is unused for long (default 90 days) | revoked, password changed, 6 months unused, Testing status (7 days), too many tokens, or a Workspace policy |
| Revocation | per grant | **project-wide**: revoking any token ends the user's grants for every client in the project |
| Identity | tenant ID + object ID (`tid:oid`) | `sub` (verified `email` for the IMAP login) |
| IMAP | `outlook.office365.com:993`, scope `IMAP.AccessAsUser.All` | `imap.gmail.com:993`, scope `https://mail.google.com/` |

## 4. Microsoft (as implemented)

- An administrator registers **one Web application** in Microsoft Entra for the Pi, with exactly Pi's callback as a Web redirect URI (`http://localhost:8799/x/pi.auth/callback` and the `https://<host>/x/pi.auth/callback` of a public Pi; `localhost` and `127.0.0.1` are different). Delegated permissions: `openid`, `profile`, `email`, `offline_access`, `IMAP.AccessAsUser.All`. No application permissions, no tenant-wide consent, no Graph mail or SMTP.
- In **Microsoft Mail sign-in** the admin enters the application (client) ID and the secret's **Value**. Pi verifies the app before saving: a sign-in with `openid` only, the one-use code exchanged with the proposed secret, the signed ID token checked. The secret never appears in chat, a repository or a log.
- Each **Mailbox** is then connected by the person who owns the account (who need not be the Entra admin). The scopes are requested at sign-in. Microsoft must allow consent for the app; organizations can block it or disable IMAP. The server is fixed to `outlook.office365.com:993` over verified TLS with XOAUTH2; no password fallback.
- Microsoft's refresh tokens rotate: each renewal returns a new one, which replaces the stored one under the per-mailbox lock. When Microsoft stops accepting a grant (`invalid_grant`, `interaction_required`, `consent_required`), the mailbox says so and offers Reconnect; it never retries in a loop. Token errors are shown only as Pi's own words and known `AADSTS` codes, never Microsoft's raw text (it can echo credentials).
- A different client ID means every Microsoft mailbox must reconnect. Removing a Mailbox deletes its local data and stored grant; Microsoft consent is revoked separately, at Microsoft.

## 5. Google (as implemented for Drive, and as planned for Mail)

### 5.1 The project is the app

A Google Cloud project carries the **audience**, the consent screen (branding), the declared scopes (**Data Access**) and the verification state. Inside it live OAuth clients. Four audiences exist:

| Audience | Who can authorize | Tokens | What the person sees | Use |
| --- | --- | --- | --- | --- |
| **Personal** | only the Google account that created the project — not even other project owners; can never change to External or Internal | no 7-day expiry, no user cap | ordinary consent; no unverified screen; no verification | one personal account. Another account needs its own Personal project and client, or an External project |
| **External · Testing** | listed test users | authorization and refresh token expire after **7 days** | the unverified-app screen and the 100-user cap apply | a trial |
| **External · In production** | any Google account; 100 users per project over its lifetime while unverified | long-lived | "Google hasn't verified this app" (Advanced → continue) | several personal accounts. Verification is a separate process (below) |
| **Internal** | accounts of one Workspace organization only (`org_internal` for others) | long-lived | no unverified screen or cap; the organization's administrator may have to allow restricted scopes (`admin_policy_enforced`) | Workspace mailboxes; never `@gmail.com` |

Verification (brand, sensitive and restricted scopes, security assessment) is what removes the warning and the cap for External apps. Exceptions from verification are Personal mode, limited audience (under 100 users), development/testing/staging, internal use and service-owned data; every app remains bound by the Google API Services User Data Policy "regardless of whether they have been verified".

### 5.2 Clients inside the project

- **Web application**: used for a Pi on a public `https://` origin. Google returns only to the **registered** redirect URIs, which must match exactly (scheme, host, port, path); loopback addresses are allowed (`http://localhost:8799/x/pi.auth/callback`, `http://127.0.0.1:…`), raw internal names are not. Changes take from five minutes to a few hours.
- **Desktop app**: a public client for installed software. Google accepts a loopback return (`http://127.0.0.1:<port>` or `http://localhost:<port>`, any port) without registration, which is how a Pi opened on `http://localhost` returns by itself. Its JSON lists `http://localhost` as its redirect; the callback path Pi uses on loopback pages is to be verified live before it is promised.
- The **client secret** is shown once at creation (since 2025); download the JSON then. Rotation allows two secrets at a time. A client unused for six months is deleted by Google (with 30 days' notice).
- **"Use this client for an AI-powered agent"**: a self-declaration for clients that drive AI agents. Google's rule: an app with human features and agent workflows *must* keep separate client IDs for each; its MCP servers accept only a marked client. Mail's client is never marked; Drive's agents client is.
- Incremental authorization (`include_granted_scopes`) is not used, and is not supported for installed apps. Without it, a token's `scope` is what that round requested and the user granted.

### 5.3 Grants

- A grant belongs to one user, one client and one project. It is created by consent, with `access_type=offline` and `prompt=consent` so that a refresh token is issued every time (Google issues one only at first consent otherwise).
- The **access token** lives about an hour; the **refresh token** until: the user revokes access (at Google or through the API), the user changes their Google password while the grant has Gmail scopes, six months of non-use, Testing status (7 days), too many live tokens (100 per account per client; the oldest stop), or a Workspace administrator's policy.
- **Revocation is project-wide.** `https://oauth2.googleapis.com/revoke` "removes all OAuth 2.0 scopes previously granted to a project, invalidating any issued access or refresh tokens for all clients registered under that project". Drive's Disconnect calls it; a mail grant in the same project would end with it. Mail therefore never calls it: removing a Gmail mailbox is a local removal.
- Grants are per client: a person with Drive connected and a Mail client in the same project signs in twice, once per client; Google's account chooser makes the second one a click.

### 5.4 Scopes that matter here

| Scope | Class | For |
| --- | --- | --- |
| `openid`, `email` | non-sensitive | who signed in |
| `drive.file` | non-sensitive | files and folders the app created (the default agents' access) |
| `drive.readonly`, `drive` | restricted | Drive view (full `drive` = Organize Drive) |
| `documents`, `spreadsheets`, `presentations` | sensitive | Docs, Sheets, Slides for agents |
| `https://mail.google.com/` | restricted | **the only scope for IMAP, POP and SMTP**: "full access, including permanent deletion". `gmail.readonly` and the other `gmail.*` scopes are Gmail API scopes and do not authenticate IMAP |

The IMAP scope is restricted, and Google's verification FAQ says to request it only if the app also permanently deletes mail, otherwise to migrate to the Gmail API. A pull-only IMAP client should therefore not rely on verification (§6). Pull-only is enforced by Mail's mbsync configuration, not by the scope. Whether the Gmail API must be enabled in the project for this scope is to be verified during setup; the Personal onboarding link takes `apis=gmail` for that purpose.

### 5.5 How Drive uses this today

- **Google sign-in** holds up to two clients of the project. The **agents client** (Desktop app on localhost, or Web application on a public host) is marked for AI agents: Google's MCP servers for Drive, Docs, Sheets and Slides accept only a marked client. Without a view client, the Drive browser goes through those servers too, within their limits.
- The **view client** (Web application, unmarked, with `/x/pi.auth/callback` and the plugin's `next` path registered) lets the Drive browser use the Drive REST API directly: files of any size, Undo for the trash, no questions. Where it exists, connecting an account covers both clients in one go: the browser returns from the first round to a Pi address that leads straight to the second round's page.
- Each **Google account** thing stores two grants: the agents' (with the scopes the person ticked) and the view's. Both are renewed through the same in-memory token cache; when Google refuses a grant it is marked expired and the Settings page offers to connect again.
- From 1 February 2027 Google's Workspace AI Tools Addendum requires tools driven by an AI model — or systematically retrieving data for AI indexing or querying — to use Google's MCP servers, except where a Workspace administrator certifies internal use; it also forbids retaining user data after the tool is disconnected. The Addendum is scoped by API and service, not by the end user's account type, so a `@gmail.com` address is no exemption. Drive's agents already go through the MCP servers for this reason.

## 6. Every way Google lets a mailbox be reached

| Path | Registration | Setup for the Pi owner | Permission | Lifetime | Status in Mail |
| --- | --- | --- | --- | --- | --- |
| **OAuth · Personal project** | yes (one page: project + client) | prefilled onboarding link, download JSON, import under Google Mail sign-in | `https://mail.google.com/` | long-lived; dies on revocation, password change, 6 months idle | planned: the default for one personal account |
| **OAuth · External project, Testing** | yes | a client in an External project; the address added as a test user | same | 7 days | possible for a trial; not for unattended use |
| **OAuth · External project, In production** | yes | same, published; stays unverified for a pull-only client | same | long-lived; warning screen; 100-user lifetime cap | planned: for several personal accounts |
| **OAuth · External, verified** | yes, plus brand verification, scope verification and a security assessment | weeks; Google's FAQ directs pull-only IMAP apps to the Gmail API instead | same | long-lived, no cap | not to be relied on; a go/no-go check before any rollout to others |
| **OAuth · Internal** | yes, project owned by the Workspace organization | admin may need to allow restricted scopes and enable IMAP | same | long-lived | planned: Workspace mailboxes |
| **App Password** | **no** | none at Google beyond 2-Step Verification; paste the 16-character password in the Mailbox form | whole mailbox, no scopes | until revoked at Google | available today through the password provider (`imap.gmail.com:993`); used for the pilot and documented as the no-setup option |
| Plain Google password on IMAP ("less secure apps") | no | — | — | — | turned off by Google; not available |
| Gmail API (REST) | yes | a client with `gmail.readonly`/`gmail.modify` | granular | long-lived | a different sync engine; not built (the plan keeps IMAP) |
| Domain-wide delegation with a service account (`gmail.imap_admin`) | yes, Workspace admin only | — | every user's mailbox | — | not applicable to personal Gmail; not built |
| Gmail MCP server for agents | yes, a client marked for AI agents | separate consent | granular | — | a possible separate agent route; not part of the mail reader |

Why OAuth is the real path even though App Passwords are simpler: an OAuth grant is revocable per Pi, visible in the person's Google account (Third-party access), survives a password change (except grants with Gmail scopes, which end with it), carries only the scopes asked for, and is what Google supports going forward. App Passwords are a convenience Google keeps narrowing: full mailbox access, no consent record, one per account, disabled by many Workspace administrators.

## 7. Rules Pi adds on top

- Secrets only through settings and sign-in forms, never in chat, repositories, images or environment variables; client secrets and refresh tokens in Pi Secrets (the vault), access tokens in server memory.
- Only humans configure, sign in and refresh; agents get the tools a thing's ticks give them and never a credential. For Gmail the plan adds a per-mailbox **Let agents read this mailbox** setting, off by default, enforced on the server for agent callers.
- The local mail cache is plaintext; Pi permissions guard plugin calls, not the operating-system user.
- Share only error codes and Pi's own messages when troubleshooting, never a callback URL or a provider's raw response.

## 8. Related documents

- `plugins/imap-mailboxes/README.md` — Microsoft setup, permissions, deployment; `GMAIL-PLAN.md` and `GMAIL-PLAN-REVIEW.md` — the Gmail plan and its review.
- `plugins/google-drive/README.md` — the two Drive clients, CatHerder's registration, agents.
- `docs/APP-REGISTRATIONS.md` — proposal (addendum to the Gmail plan) to move app registrations into shared plugins that Mail, Drive and later plugins hold through an interface.
- Pi Roam: `plugins/auth/README.md` in the installation (the sign-in form, attempts, the callback, `saveSignInCredential`); `docs/target-api.md` §7 "External sign-ins" and §15 "Secrets".

## 9. Sources

Microsoft: [Microsoft identity platform and OAuth 2.0 authorization code flow](https://learn.microsoft.com/en-us/entra/identity-platform/v2-oauth2-auth-code-flow) · [Scopes and permissions](https://learn.microsoft.com/en-us/entra/identity-platform/scopes-oidc) · [Refresh tokens](https://learn.microsoft.com/en-us/entra/identity-platform/refresh-tokens) · [Add credentials (client secret lifetimes)](https://learn.microsoft.com/en-us/entra/identity-platform/how-to-add-credentials) · [IMAP OAuth2](https://learn.microsoft.com/en-us/exchange/client-developer/legacy-protocols/how-to-authenticate-an-imap-pop-smtp-application-by-using-oauth)

Google: [Get started with the Google Auth Platform (audiences, Personal mode)](https://support.google.com/cloud/answer/15544987) · [Manage OAuth Clients (types, redirect rules, agent clients, secrets)](https://support.google.com/cloud/answer/15549257) · [When is verification not needed](https://support.google.com/cloud/answer/13464323) · [Verification FAQ (restricted scopes list, IMAP/SMTP, Limited Use)](https://support.google.com/cloud/answer/13463817) · [Restricted scope verification](https://developers.google.com/identity/protocols/oauth2/production-readiness/restricted-scope-verification) · [OAuth 2.0 for web servers (tokens, incremental authorization, revocation)](https://developers.google.com/identity/protocols/oauth2/web-server) · [OAuth 2.0 for desktop apps (loopback)](https://developers.google.com/identity/protocols/oauth2/native-app) · [Refresh token expiration](https://developers.google.com/identity/protocols/oauth2) · [Gmail IMAP XOAUTH2 and the mail scope](https://developers.google.com/workspace/gmail/imap/xoauth2-protocol) · [Gmail API policy (approved use cases)](https://developers.google.com/workspace/gmail/api/policy) · [Workspace AI Tools Addendum](https://workspace.google.com/terms/ai-tools/) · [App passwords](https://support.google.com/accounts/answer/185833)
