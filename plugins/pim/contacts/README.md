# Contacts

An **Address book** is one independent SQLite database on this Pi. Create one per audience or account. For example, keep a private local directory, a Google Contacts book and a shared team book in different workspaces. The plugin never combines books or uploads a local list on sign-in.

![Desktop list and contact details, with example data](preview.png)

[Phone preview](phone.png) · [Changes](CHANGELOG.md)

## Create an address book

In a trusted workspace where you’re an admin, choose **Settings → + New → Address book**. Name the book and pick a [source](create.png) from the four rows. A checkmark shows your selection.

- **Local address book** (default): no sign-in. Add contacts or import a vCard.
- **Google Contacts** or **Microsoft 365 / Outlook.com**: choose an application (a single choice appears by name) and sign in to the account you want to sync.
- **CardDAV**: [test the connection and choose one address book](#carddav).

Press **Make**. For remote books this downloads the contacts before the book is created. Canceling setup or a failed initial download leaves no new book. If opened from Settings, choose **Open address book**. If the first download fails or a sign-in expires, test the connection or sign in again before retrying.

### Changing credentials or stopping sync

The source is fixed. Use the gear → **Update credentials** to replace the password or sign in again to the same account. For a different account, server or collection, create a new book. Even an empty local book stays local.

[**Convert to local…**](convert.png) keeps the contacts and fields already downloaded, including groups and favorites, and removes the saved credential. It does not fetch changes, modify the remote book or revoke consent at the provider. Sync first if you want the latest changes. Provider-only data such as photos is not part of the local copy. Conversion is permanent; syncing again requires a new book.

## Using Contacts

Reopen a book in the same browser page to resume the search, filter, sort, list page, selection and unsaved edits. The page keeps these in memory, not browser storage. Save before reloading or closing the browser tab. A contact draft stays with its original source and revision.

- Search names, organizations, emails, phones, addresses, groups and notes together. Spaces separate terms. Search ignores case and combining accents and also indexes phone digits. Sort by first name, last name or company.
- Enter group names separated by commas. Filter by a group, favorites or **Shared email** (possible duplicates, not a merge). Groups and stars are local to this book, shared with its readers, even for connected books.
- Click an email, number or website to open the device's handler, or use **Copy**. Email links use `mailto:`; they don't send mail or give the mailbox plugin access to the book.
- Settings imports UTF-8 vCard 3.0/4.0 files to local books only (4 MiB / 5,000 entries per batch). It adds, never deduplicates; a rejected card cancels the batch. Export the book or an individual as vCard 4.0 (8 MiB limit). Only modeled fields are exchanged, not photos, all provider metadata or custom properties. The export includes notes, groups and a Pi-specific favorite flag. Protect downloaded files.

| With focus inside Contacts | Action |
| --- | --- |
| `/` | Focus search |
| `↓` / `↑` or `J` / `K` | Browse; `Home` / `End` select the first/last row of a page |
| `Enter` | Open the result or activate the focused button |
| `N` / `E` / `F` | New / edit / toggle favorite |
| `Ctrl` or `⌘` + `Enter` | Save |
| `Esc` | Back, clear search or cancel editing |
| `?` | Show shortcuts |

## CardDAV

Choose **CardDAV** when creating an address book. The same [connection form](carddav.png) opens for every server. Enter **Server URL**, **Username** and **Password** directly. Use the provider’s public HTTPS discovery URL, not an individual `.vcf` URL. Prefer a dedicated app password.

**Preset** is optional. The [preset dropdown](domeneshop.png) helps fill in the URL and shows sign-in instructions. Editing a prefilled URL does not require switching modes. Existing connections need no new sign-in.

| Optional preset | Server and credentials |
| --- | --- |
| [Domeneshop](https://domene.shop/faq?id=383) | `https://carddav.domeneshop.no/` · IMAP username (not necessarily the email alias) and mail password. Does not reuse or require a Mailbox. |
| [iCloud](https://support.apple.com/en-us/102654) | `https://contacts.icloud.com/` · Apple Account email and an app-specific password from Sign-In and Security. |
| Nextcloud | Public HTTPS installation URL, including any subdirectory. Pi adds `/remote.php/dav/` if needed. Use the Nextcloud username and an app password from Settings → Security. |
| Fastmail | `https://carddav.fastmail.com/dav/` · full username, not an alias, and an app password with Contacts access. |

1. **Check the server address and sharing settings.** Enter the credentials only in the form, never in chat. Changing the destination clears the password and book choices. The server must support HTTP Basic authentication over HTTPS, DAV principal and address book discovery, ETags and multiget. Private network addresses, IP literals and self-signed certificates are not supported.
2. **Test connection** lists available books. During discovery, including later syncs, Contacts sends credentials to the service and any public HTTPS hosts it directs discovery to. Only use a provider you trust. Testing does not download contacts or write to the server. Pi holds the tested login temporarily in memory. One result appears by name; choose from a list only if several books are available.
3. **Make** downloads the book and saves a separate credential in Pi Secrets for this Thing.
4. Confirm the entries match the intended address book before editing. **Sync contacts** pulls changes from other clients on demand. Browsing and search use SQLite. Saving or deleting a contact on a writable book changes it at the provider immediately.

The client uses DAV sync tokens when available, otherwise an inventory of URLs and ETags. It only downloads changed vCards. Incomplete responses, unsupported vCards or a suspiciously empty full listing leave the previous cache in place. Limits: 25,000 contacts, 4 MiB per card, 16 MiB per XML response and 96 MiB per operation. An oversized response, including large embedded photos, may prevent sync.

The editor fetches the full vCard before writing, checks its identity and version and patches supported fields. Existing photos, labels and custom properties are not rebuilt from the simplified export. Group cards, weak versions, missing UID and some complex entries are read-only. Structured addresses permit street changes only. Unsafe edits are refused. On a conflict you can save the visible fields as a **new contact** instead of overwriting the other edit, or, as an admin, discard the draft and sync.

## Permissions and accounts

**Read the sharing settings before connecting.** Viewers can read and export all fields. Editors can add, change and delete, **including at the connected provider**. Admins can also sign in, update credentials, sync and convert to local. The plugin grants these actions to people, not agents. It has no agent tools.

Google and Outlook have separate OAuth grants. Neither needs mailbox or Drive credentials. Both use Pi's normal `/x/pi.auth/callback` on the exact registered origin.

- **Google Contacts**: enable [Google App Registrations](../google-auth/), configure a registration for people (not marked for AI agents), enable the [People API](https://console.cloud.google.com/apis/library/people.googleapis.com), and grant the connecting person use of the registration. Choose the application and sign in. Requests `openid email https://www.googleapis.com/auth/contacts`. Web clients work remotely; Desktop clients need loopback. External testing grants may expire after seven days. Covers saved contacts, not a directory or Other Contacts.
- **Outlook**: enable [Microsoft App Registrations](../microsoft-auth/). In workspace Settings, create and name a **Microsoft app registration** for an Entra Web app. Grant the app delegated Microsoft Graph `Contacts.ReadWrite` permission and allow the connecting person to use the registration. Choose that application, enter the primary Microsoft sign-in address and sign in. Requests `openid profile email offline_access https://graph.microsoft.com/Contacts.ReadWrite`, not IMAP. Covers the default contacts folder only, not subfolders or the organizational directory.

If an Outlook book has no registration, use **Update credentials** to choose one and sign in again as the same user. Sync never switches applications automatically.

**Sync contacts** fetches a full snapshot for Google and Outlook or an incremental CardDAV refresh; external edits are not pushed to Pi. Saving or deleting updates the provider immediately, then the local copy. There is no background timer or offline write queue. Local search and browsing still work while disconnected from the network. A failed download leaves the previous snapshot intact. If a write times out, sync and check the provider before trying again. Providers can take time to reflect a recent change. Stale edits are rejected rather than merged; preflight cannot guarantee atomic conflict detection on every endpoint.

Only the first organization, website and address are modeled. On Google and Outlook, editing an address replaces that address with free-form text. Google shows up to 100 emails and 100 phones and refuses edits to an oversized collection. Google notes are plain text on edit. Outlook allows three emails and five phones (one mobile, two business, two home); new addresses default to business. Other provider-only fields are not backed up by vCard export.

Deleting the Thing removes its database, not the provider's contacts. Reauthorizing in a shared place may be necessary if the original authorizer loses permissions. OAuth refresh tokens and CardDAV passwords are in Pi Secrets; contact data and the opaque vault reference are stored in `server/catherder.contacts/<thing>/contacts.sqlite` under Pi's private data directory. SQLite is not encrypted by this plugin. Include that directory in secure offline backups.

## Install and verify

Use the Node version required by Pi Roam (26.15.1 or newer) and this repository's sibling `google-auth` and `microsoft-auth` folders. They supply server contracts, not mandatory running plugins. From `plugins/pim/contacts/`:

```sh
npm ci --ignore-scripts
npm run check
npm test
```

Tests run offline with synthetic books and mock provider responses. `supports-color` is pinned because the server bundler must resolve the optional dependency of `tsdav`’s logger. No live or personal data is required. After changing either imported provider contract, reinstall the physical package copies (`.npmrc` sets `install-links=true`).

For an existing Pi, first finish any pending shared plugin updates, including required dependency installs and restarts. Then register the source with `pi-roam plugin install /my-pi-roam/plugins/pim/contacts` and check `pi-roam plugin list`. Only the selected sign-in provider needs its registration plugin running; local and CardDAV books need neither. No restart is needed just to create a book once Contacts is loaded.
