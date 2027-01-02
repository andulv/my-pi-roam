# Contacts changes

## Unreleased

- Choose a named Microsoft app registration before **Make** or when updating Outlook credentials. IMAP Mailboxes is no longer required. For a book without a registration, use **Update credentials** and sign in to the same account.
- Set up remote books in New only. Existing books can renew credentials or convert to local. Retired the old setup screen, database upgrades and preset-specific CardDAV identifiers.

## [0.6.1]

- Restore the four descriptive source choices in **New → Address book**, with a checkmark on the selected row. Sign-in and CardDAV setup stay in the same dialog.

## [0.6.0]

- Choose a fixed source and finish setup in **New → Address book**. Sign in or test CardDAV before pressing **Make**. One discovered address book appears by name.
- Update credentials for the same account without changing providers. Existing unfinished books can still finish setup.
- Replace **Disconnect and clear** with **Convert to local…**. Keep downloaded contacts, groups and favorites without changing the remote book. Local books cannot be connected to a provider.

## [0.5.0]

- Use one CardDAV setup form with an editable server URL, username and password. Type the URL directly or start from an optional Domeneshop, Fastmail, iCloud or Nextcloud preset.
- The sync engine uses the same URL-based configuration for every new connection. Previously connected address books keep their IDs, credentials and sync state.

## [0.4.1]

- Use the same discovery rules for all CardDAV servers. Follow public HTTPS redirects and DAV discovery links across hosts automatically, with the same credentials. Contact reads and writes remain confined to the selected book.

## [0.4.0]

- Choose **CardDAV** in New or the gear, then pick Domeneshop, iCloud, Nextcloud, Fastmail or a custom server. Existing Domeneshop address books retain their credentials, collection and sync state.
- Validate public HTTPS endpoints and server redirects before sending credentials. Changing the server clears the password and discovery results. Reconnect stays locked to the same service, login and collection.

## [0.3.0]

- Connect a Domeneshop CardDAV address book from New or the gear. Test the mailbox login before choosing a collection. Store a separate password in Pi Secrets only after successful download.
- Use local SQLite search, manual incremental sync, immediate conditional writes and explicit conflict recovery. Preserve unmodeled vCard properties and respect read-only collections and cards.
- Keep existing local books, OAuth connections and pending setups on upgrade.

## [0.2.0]

- Choose Local, Google or Microsoft 365 / Outlook.com in the New dialog. The chosen provider’s sign-in appears directly in the new Thing or its Settings. Unfinished setup resumes on reopening; use the local option instead at any point before connecting.
- Existing local data and connected accounts retain their settings. Only admins can finish setup.

## [0.1.0]

- Added independent local address books with search, favorites, groups, possible duplicates, vCard import/export and keyboard navigation.
- Added optional Google Contacts and Outlook connections, manual refresh and direct contact edits with separate book-bound OAuth grants.
