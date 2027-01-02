# Authentication in CatHerder

An **app registration** identifies Pi to a provider. A **grant** authorizes one account for one purpose. Share the registration, not the grant. Choose the account’s workspace and check inherited access before connecting: it determines who can use the data in Pi.

## Registration and grant ownership

| Provider | Registration | Consumers and separate grants |
|---|---|---|
| Google | [Google App Registrations](../plugins/pim/google-auth/): one named Thing per OAuth client, placed where it should be usable | [Drive](../plugins/pim/google-drive/) view and agents, [Gmail](../plugins/pim/imap-mailboxes/#gmail), [Calendar](../plugins/pim/calendar/), [Contacts](../plugins/pim/contacts/) |
| Microsoft | [Microsoft App Registrations](../plugins/pim/microsoft-auth/): one named Thing per Microsoft Entra Web client, placed where it should be usable | Mail (IMAP, optionally SMTP), Calendar and Contacts (separate delegated Graph permissions) |

Google requires a distinct client marked for AI agents for Drive’s agent tools. Other purposes use unmarked clients. Connecting both Drive clients requires the same Google identity on both consent screens, not just matching email addresses. Microsoft uses the tenant and user IDs, not an editable alias.

**Provider availability:** Consumers bundle the [Google](../plugins/pim/google-auth/contract.server.ts) and/or [Microsoft](../plugins/pim/microsoft-auth/contract.server.ts) contracts at install time and resolve the provider at runtime. A disabled provider prevents use of its grants without disabling unrelated features. Calendar and Contacts do not require Mailboxes for either provider.

## Who can do what

| Operation | Authority and storage |
|---|---|
| Register a client | A human administrator enters credentials in Settings. The public contract exposes metadata, never the saved secret. Pi Secrets stores the secret under the registration. |
| Connect | A person with Manage on the consumer and Use on the selected registration starts a `pi.auth` attempt. Contacts also supports signing in while creating a book under Make permission. |
| Authorize | The provider’s server checks the purpose, allowed scopes, redirect, state, PKCE, signed identity, audience and nonce. `pi.auth` binds the attempt to the person and target. The consumer adopts the result once; Mail verifies IMAP login before replacing a connection. |
| Use and renew | The consumer owns the refresh token in Pi Secrets and caches short-lived access in memory. Its own permissions govern people and agents. A scheduler running as the server is not the original authorizer. Both providers recheck that person’s access and the registration even on cache hits. |
| Rotate | Replace the secret on the **same client**. An updated registration invalidates unfinished attempts and cached access, not the underlying grant. Save any rotated refresh token before discarding stale access. A different client requires new consent. |
| Disconnect | Drive forgets only that instance’s grants. Revoking access **at Google** can affect every client in that project for the user. Losing access or failing renewal does not erase a local mail mirror. |

## Deployment decisions

- Use **Settings → + New** in Global for shared registrations or in a project to limit the audience. Registrations are configuration Things, not accounts. Creating a registration alone grants no access to provider data.
- Microsoft requires a Web application. The admin verifies the ID, secret and exact callback with `openid` before saving. Each account requests its own delegated permissions. See [Entra setup](../plugins/pim/microsoft-auth/#set-up-a-client).
- Google Desktop clients need Pi on HTTP loopback. For remote access use a Web client with [exact redirect URIs](../plugins/pim/google-auth/#where-google-sends-the-browser). External apps in Testing typically require renewed consent after seven days for these data scopes. Personal apps are for their creator; Internal apps require the matching Workspace organization.
- IMAP grants are broader than Mail’s default read-only behaviour. Before a wider Gmail rollout, check [restricted-scope verification](https://support.google.com/cloud/answer/13463817). Google directs apps not needing permanent deletion toward the Gmail API. Do not assume verification or an exemption.
- Before using indexed Google data with models, review [Limited Use](https://developers.google.com/terms/api-services-user-data-policy), the [Workspace AI Tools Addendum](https://workspace.google.com/terms/ai-tools/), model-provider transfers and retention. Where removal is required, account for the mirror, index and agent copies. A timeout or failed renewal alone is not proof of revocation.

Never put credentials or callback URLs in chat, logs or source control. Share the provider’s error code instead. Pi permissions do not isolate files from the OS user running Pi.
