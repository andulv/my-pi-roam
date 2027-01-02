# Google App Registrations

A **Google app registration** is one named Google OAuth client, not a Google account or a whole Google Cloud project. Several [Google Drive](../google-drive/) accounts and [Gmail mailboxes](../imap-mailboxes/#gmail) can use the same registration. Each account signs in separately. Registrations have Settings, not a view or agent tools.

## Set up a client

1. As an admin of the place, choose **+ New → Google app registration**. Use Global to share it across Pi, or a project or private workspace for a smaller audience. Name it by purpose, e.g. “Drive view” or “Drive agents”. The site admin normally sets these up once at Global. Users choose existing registrations when they connect their accounts; the sign-in form never asks them to configure an app.
2. In [Google Cloud](https://console.cloud.google.com/auth/clients/create), configure the consent screen and create a client. For an External app in Testing, add test users; their Drive and Gmail sign-ins expire after seven days. Settings links to the APIs to enable.
   - **Gmail IMAP**: leave the AI agent option off. The same registration can also serve Drive view. Gmail has its own authorization and needs only the normal Pi callback. Check the [Gmail trial and scope limitations](../imap-mailboxes/#gmail) first.
   - **[Calendar](../calendar/) and [Contacts](../contacts/)**: leave the AI agent option off. Enable the Calendar API or People API respectively. Each calendar and address book signs in separately; no Drive or mail grant is reused.
   - **Drive view**: enable the Drive API. Leave **Use this client for an AI-powered agent** off.
   - **Drive agents**: enable the Drive, Docs, Sheets and Slides APIs and their MCP services. Turn the agent option on. For one account on a local Pi, [Personal setup](https://console.cloud.google.com/auth/overview/personal?apis=ws,wsmcp,tasksmcp&clientType=desktop&isAgent=true) creates a marked Desktop client instead of the manual setup.
3. Choose the client type below. Download the client JSON. In the registration’s Settings, match **Marked for AI agents** to Google Cloud before choosing **Import JSON…**. The JSON doesn’t declare the mark. Google [requires distinct client IDs](https://support.google.com/cloud/answer/15549257) for the two uses; Pi refuses conflicting marks for the same ID.
4. Choose the registration when connecting a Google account in Drive or choosing Gmail → Registered application in Mailbox. Importing a client does not give access to files or mail.

### Where Google sends the browser

- **Desktop app** works for either purpose only when you open Pi at `http://localhost:<port>` or `http://127.0.0.1:<port>`. No redirect setup is needed. Sign in separately for each purpose.
- **Web application** works remotely. In Google Cloud, add the exact **Authorized redirect URIs** shown in Settings for each Pi address you use, including the port if present. For example:
  - Both clients: `https://pi.example.com/x/pi.auth/callback`
  - Drive view client only: `https://pi.example.com/x/catherder.google-auth/next` to continue directly to the second authorization when connecting both Web clients.

## Permissions and changes

People with Viewer access can see client metadata and use the registration to sign in. Only admins can make a registration or import a client. The client secret goes into Pi Secrets under the registration; the saved secret is never shown. Keep the downloaded JSON out of chat and source control.

**Edit redirect URIs…** lets an admin update a Web client’s list without a new secret. Add exact redirect URIs in Google Cloud first, then paste them into Pi, one per line. Keep all addresses still in use. Use HTTPS or local HTTP with a port. The optional second redirect belongs only to unmarked clients. This list neither changes Google Cloud nor admits new hosts to Pi. Changing it keeps connected grants but interrupts unfinished sign-ins.

**Replace JSON…** updates the secret or redirect URIs without asking connected accounts to sign in again. The client ID, Web/Desktop type and AI agent setting must match. For a different client, make another registration. An unfinished sign-in must start over if you replace the file.

To rotate a secret, add a new secret on the same client in Google Cloud, download the updated JSON and import it using **Replace JSON…**. Verify Drive access before retiring the old secret. Pi checks the file locally; Google checks the secret on the next renewal. If Google rejects the secret, correct the import rather than disconnecting the accounts.

Removing or disabling a registration interrupts the connections using it. To disconnect just one account, use **Disconnect** in Drive. Pi does not revoke consent at Google; removing access in your Google account can affect all your grants in that Google Cloud project.

## Development

With Node 26.15.1 or newer: `npm ci --ignore-scripts`, `npm run check`, `npm test`. The offline test checks client file rejection and credential redaction. `contract.ts` exposes metadata and write-only import; `contract.server.ts` defines the server-only sign-in and renewal interface.
