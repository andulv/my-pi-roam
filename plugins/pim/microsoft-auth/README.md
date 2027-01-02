# Microsoft App Registrations

A **Microsoft app registration** is one named Microsoft Entra Web client. Share the registration, not the account. Each [mailbox](../imap-mailboxes/#microsoft-365-and-outlookcom), [calendar](../calendar/) and [address book](../contacts/) signs in separately. Registrations have Settings, not a main view or agent tools.

## Set up a client

1. As an admin, choose **Settings → + New → Microsoft app registration**. Use Global to share the client across Pi or a project for a narrower audience. Name it, for example “Work Outlook”.
2. In [Microsoft Entra](https://entra.microsoft.com/), open **App registrations**. Choose or create an application supporting accounts in any organizational directory and personal Microsoft accounts. Under **Authentication → Web**, add the exact redirect URI shown in Pi for every address you use. For example, `https://pi.example.com/x/pi.auth/callback`. Use HTTPS remotely; for local development use `http://localhost:<port>/x/pi.auth/callback`.
3. Use **delegated** permissions only. Account sign-ins request `openid`, `profile`, `email`, `offline_access` and the permissions below. Configure only the services you need. Your organization may require admin consent.

   | Consumer | Additional delegated permission |
   |---|---|
   | Mailbox | Exchange Online `IMAP.AccessAsUser.All`; add `SMTP.Send` only for sending |
   | Calendar | Microsoft Graph `Calendars.ReadWrite` |
   | Contacts | Microsoft Graph `Contacts.ReadWrite` |

4. In the registration’s Settings in Pi, enter the **Application (client) ID** from Overview and the client secret **Value** from Certificates & secrets, not the Secret ID. Choose **Verify and save with Microsoft**. Keep Settings open while verifying. Pi checks the app and redirect with `openid` only. This does not authorize access to anyone’s mailbox, calendar or contacts.
5. Select the registration in the account’s sign-in form and sign in with the account’s primary Microsoft address. The account holder need not be the person who registered the application.

## Permissions and rotation

People with **Use** can choose the registration. Only admins can create and configure one. Pi Secrets holds the secret under the registration; the saved secret is never shown. The provider checks the original authorizer’s access to the registration and the consumer. Revoking access or disabling the provider interrupts future use of the grant without deleting local data.

To rotate the secret, create a new value on the same Entra application, verify and save it here, then retire the old secret. Existing grants stay bound to the same client; unfinished sign-ins must restart. For a different client ID, make another registration. For `AADSTS7000215` or `AADSTS7000222`, check the Value or create a new secret. For `AADSTS50011`, check the exact Web redirect URI.

## Development

With Node 26.15.1 or newer: `npm ci --ignore-scripts`, `npm run check`, `npm test`. The offline test checks the verification request and rejection of duplicate callback parameters. [Registration contract](contract.ts) · [Server-only provider contract](contract.server.ts) · [Authentication model](../../../docs/AUTH.md)
