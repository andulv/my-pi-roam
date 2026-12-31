# App registrations as shared plugins — addendum to the Gmail plan

**Status:** Approved by Anders on 31 December 2026. Implement Google registrations and Drive first. Disconnect forgets only that Drive instance’s grants. No migration, fallback to legacy registrations or compatibility layer. See `plugins/imap-mailboxes/GMAIL-PLAN.md` for the next consumer.

## 1. Decision in one paragraph

Take the OAuth **app registrations** out of the mailbox and Drive plugins and into one plugin per provider: **Google App Registrations** (`catherder.google-auth`) and **Microsoft App Registrations** (`catherder.microsoft-auth`). Each contributes a kind — *Google app registration*, *Microsoft app registration* — of which an admin, or any person in their own workspace, makes **named instances** ("Drive agents", "Mail", "OneDrive", or just one). Consumer plugins (IMAP Mailboxes, Google Drive, later OneDrive/SharePoint and others) **use a registration through two contracts**: a public one that shows only metadata and admin setup, and a **server-only** one that does the OAuth work and is the only code that touches the client secret or sees a token. Consumers never name the plugin at runtime, so each stays installable alone and simply does not offer that sign-in when the registration plugin is absent. The provider's OAuth code (authorization round, token exchange, ID-token checks, renewal, error wording) lives once, in the registration plugin. Grants (a person's refresh token) stay under the thing that uses them, exactly as today.

Why now: the OneDrive/SharePoint integration and multi-user Pis both want this. A person in a private workspace can add their own Google registration (their own Personal-mode project) and connect their mailbox through it, with no admin and no shared secret; an admin's company registration made at Global serves everyone. The Gmail plan's "Mail owns its registration" choice was optimising for one plugin and one user.

**Scope:** Google sign-in is optional at runtime. Each consumer owns its own grants. A person authorizes a separate grant for each connected thing, even when reusing an app registration.

## 2. Goals and non-goals

Goals:

- One implementation of Google OAuth and one of Microsoft OAuth, reused by every plugin.
- Several registrations per Pi, named by purpose, made where they should apply (Global, a project, a private workspace).
- Consumers stay independent: no Pi `requires` on a registration plugin, no cross-plugin private imports, no reading another plugin's store.
- **No OAuth token crosses a remote contract**. Client JSON is write-only input to an administrator setup method; only the registration server reads the stored secret. Tokens stay between trusted servers and Pi Secrets.
- Microsoft's and Google's different rules (marked clients, audiences, verification, token rotation) live with the provider.

Non-goals: changing the IMAP/mbsync sync path, the `pi.auth` attempt and adoption model, the Drive view, or the permission model of Mailbox/Google account things.

## 3. Plugins, kinds, names

Following `CONTRIBUTING.md` (kebab-case folder, `catherder.<name>` id, Title Case title, product spelling kept):

| Folder | Pi id | Package | Title | Kind | Thing name examples |
| --- | --- | --- | --- | --- | --- |
| `plugins/google-auth/` | `catherder.google-auth` | `catherder-google-auth` | Google App Registrations | `catherder.google-auth.registration` — *Google app registration* | "Drive agents", "Drive view", "Mail", "Anders' Gmail" |
| `plugins/microsoft-auth/` | `catherder.microsoft-auth` | `catherder-microsoft-auth` | Microsoft App Registrations | `catherder.microsoft-auth.registration` — *Microsoft app registration* | "Microsoft 365", "OneDrive" |

Two plugins rather than one merged "registrations" plugin: a Google-only Pi does not ship Microsoft code, and each provider's very different logic stays with one owner. They may share small structural types and test vectors (a dev dependency), not a third runtime owner.

If a Pi **interface** is used beside the kind, it needs a name distinct from the kind's (both are served as `<name>.kind`, so `google-auth.registration` twice would collide): for example interface `catherder.google-auth.oauth-client` and kind `catherder.google-auth.registration`. With one kind per provider, the concrete kind's metadata contract plus the server-only backend (§4) is enough; introduce an interface only when a second kind implements the same contract.

"Invisible" in Pi terms: a kind with a Settings page and a Make, but no view, app or agent tool of its own. The kind still appears under Settings → Things and in "+ New"; consumers offer "Add a registration" in place so nobody has to look for it.

**One thing is one OAuth client** — what Google's downloaded JSON and Microsoft's application (client) ID are — not one project. A free-text label ("Personal project", "omnishop tenant") groups instances of one project. Google's rule that human and AI-agent workflows use separate client IDs becomes a boolean on the thing (**Marked for AI agents**): an admin's assertion, checked by the provider backend, and refused if the same client ID is registered twice with conflicting marks.

## 4. Two contracts, not one

Pi thing contracts are **remote**: any method a tick names is callable from a page, by a person or an agent holding that tick. An earlier sketch put `finish → grant` and `renew → token` there; that would hand a refresh token to whoever holds Use. The design splits them.

### 4.1 Public metadata contract (the kind's remote contract)

What a page needs to show and pick a registration, and what an admin needs to set one up — no secret is ever returned by it:

```ts
state: {
  provider: oneOf("google", "microsoft"),
  label: str(),                                 // the thing's purpose, as the maker named it
  clientId: str(),                              // public
  type: oneOf("web", "desktop"),                // Google; Microsoft is always "web"
  redirectUris: arr(str()),                     // Google Web clients; informational
  agentMarked: bool(),                          // Google only
  ready: bool(),                                // a secret is stored
  audience: opt(str()),                         // Google: personal | external | internal, as the maker declared it
},
methods: {
  setClient: method(obj({ file: str() /* or id + secret for Microsoft */, agentMarked: opt(bool()) }), obj({ error: str() })),  // Manage
  verify: method(obj({ attempt: AttemptId }), obj({ error: str() })),   // Microsoft: adopts the admin's openid-only round for a proposed client/revision
},
ticks: {
  read:   { for: "people", atLeast: viewer },                   // see label, client ID, readiness: to pick it
  use:    { for: "people", atLeast: viewer, gives: ["read"] },  // eligibility only: the backend checks it; no method is named here
  manage: { for: "people", atLeast: admin, gives: ["read", "setClient", "verify"] }, // setClient, verify
}
```

- `use` grants no method. It is the eligibility the server-only backend and the consumer check; the maker of a registration does **not** automatically get Manage beyond what the place gives (an admin making it at Global has it there; a person making it in their private workspace is admin of that place).
- `verify` is not a standalone `verify({})`: it adopts, once, an admin's `openid`-only authorization round for a *proposed* client and revision (as `MicrosoftApp.setClient` does today), so a wrong secret or redirect is caught before anything is saved.

### 4.2 Server-only OAuth backend

The OAuth work is a **versioned server-only contract** contributed by the registration plugin and read only by server code — a Chord registry by name (`<plugin>Plugin.registry("oauth", { version: 1 })`, the pattern of `MachineHosts`' connectors) or a `local` contract. Consumers pin the registration package as a build dependency and import its `contract.server.ts` (Pi bundles a copy; a registry is Chord's by name, so copies resolve to one). With the plugin absent or off the registry has no contribution, and the consumer hides the sign-in. Because this is in-process server code, the `CredentialInteraction` can be passed as a callback, exactly as `CredentialFlow.run` receives it; no plain-data `begin`/`finish` split is needed.

```ts
type Backend = {
  signIn(args: {
    registration: ThingId;                       // the held registration; the backend checks kind AND owning plugin before using its secret
    purpose: "gmail-imap" | "drive-view" | "drive-agents" | "outlook-imap" /* later: graph-files, graph-sites */,
    loginHint?: string,
    interaction: CredentialInteraction,          // from the consumer's flow: prompt, notify, catchRedirect
    returnMode: "callback" | "next",             // callback: Pi's /x/pi.auth/callback; next: Drive's two-round sequence through NEXT_PATH
    ctx,
  }): Promise<Grant>;
  renew(args: { registration: ThingId; purpose: string; refresh: string; signal: AbortSignal; ctx }): Promise<{ access: Access; refresh?: string }>;
};
// Grant = { access: { token, until }, refresh: string, identity: string, email: string, scopes: string[],
//           client: string, resource: string }   // identity: Google sub, Microsoft tenant:object
```

Rules the backend enforces (not the picker):

- **Purposes map to allow-listed scopes**: `gmail-imap` → `openid email https://mail.google.com/`; `drive-view` → `openid email drive`; `drive-agents` → `openid email` + the scopes the account ticked; `outlook-imap` → `openid profile email offline_access IMAP.AccessAsUser.All`; later `graph-files`/`graph-sites`. A consumer cannot ask for arbitrary scopes.
- **The client mark**: `drive-agents` requires a marked registration; every human purpose refuses one. Conflicting marks for one client ID are refused at registration time.
- **The round**: admitted origin from the consumer's `ctx` (`browserOrigin`), provider-checked exact redirect (a Web client's registered URIs; a Desktop client's loopback), the catcher reserved before the URL is opened, fresh `state`, PKCE S256 and nonce. The single-use `state` is bound in server memory to the person, the consumer thing, the registration, its client ID and revision, the exact redirect URI, the verifier, the nonce and an expiry; it is dropped on cancel, failure, replay, timeout and plugin reload. Drive's two-round sequence and its account-equality check are kept.
- **Claims and results**: issued by the token endpoint over TLS; checked `aud`/`iss`/`exp`/`nonce`/`email_verified` (and signature, as the plan decided, with the JWKS-outage error path); answers granted scopes, durable identity, verified email, the token's resource/audience, access expiry and, when the provider rotates, the new refresh token. Microsoft renewal pins the resource and the scopes per consumer (a mailbox grant and a Graph grant are different resources).
- **Typed errors**: the person needs to sign in again (`invalid_grant`, password change, Testing expiry, revocation) · temporarily unavailable (network, 429, JWKS outage) · missing permission (`access_denied`, `admin_policy_enforced`, `org_internal`) · changed registration (client ID or revision differs) · bad client (redirect mismatch, unverified client). Each consumer maps them to its own words.
- The consumer, not the provider, checks a mailbox with `mbsync -l` and the candidate access token before committing anything.

### 4.3 Background access and the durable binding

Verified twice — in Pi's `thingAs` (a context without a principal is the `server` caller, admitted for every thing) and in an isolated `kindServer` experiment (a scheduler facet held a thing through an interface from `onLive` and received `caller=server` with every tick). That makes background renewal *possible*; it is not permission by itself. The consumer therefore persists an **authorized binding** with the grant: the registration's thing ID, expected provider, client ID and purpose, and the person who authorized it at adoption. At every renewal, also on cache hits, the consumer checks: the registration thing exists and is active (not archived or deleted), its kind and owning plugin are the expected ones, its client ID and mark still match the purpose, the binding matches, and the consumer's own access rules still hold. Use lost, thing moved out of reach, provider disabled or reloaded, restart with nobody signed in, client rotated: all fail closed with "registration unavailable — reconnect", never a retry loop. **Never authorize from a picker's ID alone.** These negative cases are the first tests written (§9).

## 5. How consumers use it

- **Dependency:** the consumer pins the registration package as a build dependency and imports its contracts (Pi bundles a copy; a plugin's production code imports nothing outside its folder by path). No `requires` in `plugin.json`. Test both the optional package and the disabled-provider case: new sign-ins are hidden, existing accounts stay visible with an actionable status.
- **Server side:** `self.registry(GoogleOAuth).value` (the backend; `undefined` when absent) and the things list of the kind for what the person may use. No page-side `thingAs`: page code reads what server code holds.
- **The consumer's `CredentialFlow.run`** becomes thin: check the person holds Manage on the consumer thing and `use` on the registration (at start and again at adoption), call `backend.signIn(...)` with its purpose and interaction, return the grant to `pi.auth`. Adoption (`saveSignInCredential`, `binding: "thing"`), the refresh token in Pi Secrets under the consumer's thing, access tokens in memory, the lock and the scheduler are unchanged.
- **Renewal:** `backend.renew(...)` through the binding (§4.3); Microsoft's answer replaces the stored refresh token, Google's usually has none.
- **Picker:** lists the registrations the person may `use` and whose mark fits the purpose; exactly one is preselected; none, and the form offers **Add a Google app registration** / **Add a Microsoft app registration** in place.

**Mailbox options, revised:**

| Option | Needs | Fields |
| --- | --- | --- |
| Password or app password | nothing | host, port, user, password; a **Gmail** preset fills `imap.gmail.com:993` and shows the app-password hint. Not a new credential type: the same Gmail pull-only and agent protections apply, including to direct `configure` calls; app passwords only where the account is eligible |
| Microsoft sign-in | a Microsoft app registration the person may use | unchanged: sign-in address, optional display alias, refresh interval, plus the registration picker; reconnect semantics unchanged |
| Google sign-in | a Google app registration the person may use (never marked) | the registration picker and the refresh interval; Google supplies the address, nothing typed |

The mailbox record gains `registration: <thing id>` beside `microsoft: { client, identity }` / `gmail: { client, sub }`.

**Google Drive** uses two registrations: the marked one for agents (its MCP tools) and an unmarked Web one for the view, when both exist; "connect both in one go" stays (`returnMode: "next"`), spanning the two. Its `Google sign-in` configuration thing and the `view`/`agents` client slots go away. Use verified `sub` as the stable account identity from the first sign-in.

**OneDrive/SharePoint (later)** holds a Microsoft registration and asks for purpose `graph-files` / `graph-sites`; same registration as mail or another, as the owner prefers (consent is per permission in Microsoft; a refresh token yields tokens for several resources).

## 6. Who may make and use registrations

- An **admin** makes registrations at Global (or a project) for everyone: the company Google project, the Microsoft 365 tenant app. `manage` stays with admins there.
- **Any person** makes one in a workspace where they may make things (their private workspace, a project they edit): their own Google Personal-mode project, their own Microsoft app. `manage` is theirs there through the place; nobody outside sees it.
- **Using** a registration is low risk — the secret never leaves the registration, and what it enables is a consent round under that client's name — so `use` is granted to whoever may read the thing. A Mailbox's Manage holder must also hold `use` on the registration; the backend and the consumer check it, not the picker.
- The registration's Settings page shows the exact callback to register for the current origin (`https://<host>/x/pi.auth/callback`, or `http://localhost:<port>/…`), the Desktop-client shortcut for loopback, Google's prefilled Personal-mode link, and the verify/replace controls.

## 7. Secrets, revocation, lifetimes

- The client secret is stored in Pi Secrets under the registration thing; only the registration plugin's server code reads it.
- Google: revocation at Google is project-wide. **Drive Disconnect clears only the selected account thing’s local grants and cached access.** It never calls `/revoke`, deletes the registration, or affects other instances. Mail and the registration plugin never call `/revoke` either. Explain how Google account consent differs from disconnecting in Pi.

- Microsoft: the secret has an expiry; the registration shows it when known and lets an admin replace it in place; a changed client ID is a new registration (consumers refuse renewal across clients).
- No grant, token, code or callback parameter reaches a tool, a log, a config file or the page.

## 8. Clean cutover

Create new registrations from client JSON and connect accounts again. No migration wizard, automatic secret copying or support for old slots. Do not delete user data as part of the deployment.

## 9. Order of work

1. **Negative-case tests first** for the binding (§4.3): private workspace, archived or deleted registration, lost Use, disabled and reloaded provider, restart with nobody signed in, rotated client.
2. `catherder.google-auth`: the kind and metadata contract, the Settings page, the server-only backend with purposes, moved from `google-drive/oauth.ts`; its contract test kit.
3. Drive onto it (two registrations, the two-round sequence) and local-only Disconnect.
4. Gmail per `GMAIL-PLAN.md` on top of it. **Personal Gmail does not wait for the Outlook migration.**
5. `catherder.microsoft-auth` from `imap-mailboxes/microsoft.ts` and `microsoft-server.ts`; Mail's Microsoft path onto it — in parallel with 2–3 or after 4, as suits.

## 10. Costs and risks

- More moving parts for the simplest single-user Pi: one more plugin and one thing before the first mailbox. The in-place "Add a registration" and the prefilled links keep it to about a minute.
- A server-only contract is versioned like any other; publish its shape (§4.2) once consumers exist. Keep the public contract minimal from the start — anything added to it later is reachable from pages.
- Drive's connect flow gets two registrations to choose; the account's "in one go" needs both present.
- The test matrix is registrations × consumers; the backend's test kit keeps that to one case set per consumer, plus the fake-registration consumer tests.
- Test with temporary Pi instances, synthetic clients and fake Google responses, never a working grant.

## 11. Record of the discussion

Both sessions agree: provider-owned registrations with independent consumer grants and one named client per thing (Q1); the public/server-only split of §4, purposes as an allow-list, mark enforcement and single-use state binding (Q2); two provider plugins with independent server-only contracts and distinct interface/kind names if an interface is used (Q3); clean cutover and local-only Disconnect per the owner’s decision (Q4); a Gmail preset under Password with no new credential type, Microsoft fields unchanged (Q5); background holds proven, with a durable binding that fails closed and its negative tests first (Q6).

Corrections made to `docs/AUTH.md` during the discussion: Drive today identifies an account by the ID token's `email` claim only (no `sub`/nonce check; that is planned for Gmail); `mbsync -l` validates a password today, not a Microsoft sign-in (the Gmail plan adds it for OAuth); a Google grant with Gmail scopes does **not** survive a password change; `drive.file` is a non-sensitive scope, unlike `drive.readonly` and `drive`.
