# CardDAV for Contacts — implementation and interoperability

**Contacts 0.6.0:** [CardDAV setup](README.md#carddav) uses one editable server URL, username and password for all providers. The optional presets are form shortcuts. A book has one remote collection, explicit refresh and immediate conditional writes. `dav.ts` uses `tsdav` for DAV requests, `dav-card.ts` uses `ical.js` for vCards, and `database.ts` keeps the local cache and sync checkpoint. The standalone scripts below are optional experiments, not runtime dependencies.

## Creation and conversion

**Test connection** is available before creation to people allowed to make a book. Pi Auth holds the tested credentials temporarily in memory for that person. Make accepts a single-use attempt and one of the discovered IDs, not a password. It checks the workspace, discovers the selected collection again and downloads a complete snapshot before saving the book. Closing the form discards an unused test; abandoned attempts also expire. For existing books a password update always uses the original username, server and collection. Converting to local clears the link, credential and sync state and retains the modeled fields without contacting the server.

## Server trust and compatibility

- `dav-presets.ts` defines URL suggestions and login hints. `dav-network.ts` validates every URL, rejecting userinfo, query strings, fragments and IP literals. The Nextcloud preset appends `/remote.php/dav/` to an installation URL. For a bare host whose root returns a web page or does not support PROPFIND, the client also tries `/.well-known/carddav` ([RFC 6764](https://www.rfc-editor.org/rfc/rfc6764)). It does not search DNS service records or retry failed logins.
- The Undici dispatcher uses a socket-level DNS lookup with `ipaddr.js` to reject non-public results, including mixed public/private answers. It preserves TLS hostname verification. `dav-transport.ts` validates every target before sending credentials. Only discovery PROPFIND can follow redirects (at most three). Discovery follows public HTTPS redirects and principal, home and collection URLs across hosts. These hosts receive the same credentials, including during later syncs. There is no provider allowlist or approval step. No redirects on writes or contact downloads. Check the destination yourself: a public server can still be untrustworthy.
- New connections bind the picker ID to the server URL, login, principal and collection. A preset is never sent by the form or stored on a new connection. The compatibility code recognizes v3/v4 collection IDs and keeps their sync tokens and vault references. Neither the login nor the configured URL is returned to non-admin readers. Calendar is unchanged.
- Anonymous PROPFIND checks with a current-user-principal body reached HTTP 401 on `https://contacts.icloud.com/`, `https://carddav.fastmail.com/dav/` and the Domeneshop root. This verifies reachable authentication endpoints, not account interoperability. Tests cover four suggested endpoints and a manually entered URL with mock credentials, including cross-host discovery by redirect and DAV links, server-change protection and v3/v4 upgrades. No authenticated production account was used.

## Domeneshop evidence and open question

[Domeneshop documents CardDAV](https://domene.shop/faq?id=383). Live HTTPS checks **without credentials** at `https://carddav.domeneshop.no/` returned HTTP 401, a `Basic` challenge with realm `DomeneshopDAV` and UTF-8, a `DAV` header including `addressbook`, and a SabreDAV 4.6.0 XML response. `PROPFIND /.well-known/carddav` returned HTTP 301 to `https://caldav.domeneshop.no/`. The preset starts at the documented root. Neither 401 nor the public DAV header establishes which books a user has, write privileges, or whether RFC 6578 sync is enabled.

**Does webmail see the same entries?** Not established. [Domeneshop links to two webmail platforms](https://domene.shop/email). IMAP does not expose an address book. Even successful CardDAV login doesn't prove that a specific webmail directory is the same collection. No user account or real contact was used in these experiments. The mailbox Thing’s password is separate from the credential Contacts stores for its own book.

### Check one account privately

Run `python3 scripts/check-domeneshop-carddav.py` from the repository in a **private terminal** (or copy that one file to your own computer; Python 3 standard library only). Enter the IMAP login name, not necessarily the email alias, and mail password at the hidden prompts. Never send credentials in chat. The checker connects only to the fixed HTTPS host; it doesn't read Pi, save the password or follow redirects.

- It first lists available books and advertised capabilities. Enter exits read-only. Choose a book number only if it should receive a temporary contact visible to its readers.
- The check uses a new random URL and UID, `If-None-Match: *`, one-card multiget, a conditional edit including `ÆØÅ`, a stale edit and, when a token is available, incremental reports. It doesn't download existing cards. A report can include other changed URLs and ETags, which aren't printed.
- **While paused**, refresh Contacts in the webmail you normally use. Search for the displayed `Pi CardDAV Test …` or its short suffix. Verify the note. Do not edit the test card. Press Enter to clean up, wait for verified absence, then refresh webmail again. If not found, check other books before concluding the two systems are separate.
- Cleanup checks identity and version, then deletes only with `If-Match`. A changed card, interrupted network or forced shutdown can leave the temporary entry. Check the exact printed name if cleanup isn't verified. Share only the status lines and whether webmail showed it, not passwords, identifiers or book names.

## Local interoperability results

Tested on loopback with fictional accounts: [SabreDAV 4.6.0](https://github.com/sabre-io/dav/blob/4.6.0/examples/addressbookserver.php) with its SQLite PDO backend, Basic auth and optional DAV Sync plugin, and [Radicale 3.9.4](https://radicale.org/). These are **not** Domeneshop account results. Matching server versions don't imply matching backends or plugins.

| Test | SabreDAV | Radicale |
| --- | --- | --- |
| Principal → home → collection; multiget | 207 | 207 |
| Conditional create; repeated create at same URL | 201; 412 | 201; 412 |
| Edit; stale edit; stale delete | 204; 412; 412 | 204; 412; 412 |
| Current delete; subsequent GET | 204; 404 | 200; 404 |
| Token reports: create / unchanged / update / removal | 1 / 0 / 1 / 1 | 1 / 0 / 1 / 1 |
| Invalid token; `tsdav` recovery to full report | 403 → 207 | 403 → 207 |
| Default GET and multiget after uploading vCard 4.0 | 3.0 | 4.0 |
| Synthetic note edit with `ical.js` | `ÆØÅ`, custom `X-LAB` and email type retained | Same |

A `node:sqlite` prototype injected an exception between writing the card changes and writing the sync token. Both the prior card and cursor survived. A successful refresh kept the local star. The private checker also passed against both test servers with simulated interruption and a competing edit during the webmail pause: it cleaned up the former and refused to delete the latter. With SabreDAV's Sync plugin disabled, discovery no longer returned a sync token or `sync-collection`; the normal contact operations still worked.

**Format caveat:** SabreDAV returned either 3.0 or 4.0 for the same resource and ETag depending on `Accept: text/vcard; version=…`. See [Sabre's negotiation code](https://github.com/sabre-io/dav/blob/4.6.0/lib/CardDAV/Plugin.php). A default response is not necessarily the original bytes. Request a consistent supported format for both GET and multiget; test conversions before allowing edits. Avoid converting a 4.0 card into a simplified 3.0 one on a routine edit.

### Reproduce the mock experiment

[Runnable JavaScript sample](../../scripts/carddav-lab.mjs) (Node 26, Python with venv). It starts its own local Radicale fixture, creates a disposable book, runs assertions, stops the server and removes the store. From the repository root, in a scratch directory without changing plugin dependencies:

```sh
lab=$(mktemp -d)
cp scripts/carddav-lab.mjs "$lab/"
(
  set -e
  cd "$lab"
  python3 -m venv env
  env/bin/python -m pip install radicale==3.9.4
  npm install --ignore-scripts --no-audit tsdav@2.5.3 ical.js@2.2.1
  PATH="$PWD/env/bin:$PATH" node carddav-lab.mjs
)
```

The intentional invalid token produces a 403 in the fixture log. Assertions must pass and the final delta must be `deleted 1`. Remove the scratch directory afterwards. The sample assumes a single synthetic record, not a general sync engine. The separate SabreDAV experiment used the project's [example schema](https://github.com/sabre-io/dav/tree/4.6.0/examples/sql), principal `principals/lab`, one book and an `AbstractBasic` test backend in place of the sample digest backend.

## Reuse decisions

| Source | What to borrow, and what not to delegate |
| --- | --- |
| [tsdav](https://github.com/natelindev/tsdav) 2.5.3 (MIT), [published source](https://unpkg.com/tsdav@2.5.3/dist/tsdav.mjs) | `createAccount` with explicit `rootUrl`, `loadCollections: true`, no object download; `propfind`, `addressBookMultiGet`, `syncCollection`, `createVCard`, `updateVCard`, `deleteVCard`. `smartCollectionSyncDetailed` works in the lab with `objectMultiGet: addressBookMultiGet`. For production, own checkpoints, batching, incomplete results and deletion policy. Its basic path can fetch the whole book, and the write helpers can omit a missing ETag. Check HTTP status, not just promise resolution. |
| [Sabre client guide](https://sabre.io/dav/building-a-carddav-client/) and [Thunderbird CardDAVDirectory](https://github.com/mozilla/releases-comm-central/blob/master/mailnews/addrbook/modules/CardDAVDirectory.sys.mjs) | Request URLs and ETags first; fetch only changes in bounded multiget batches. Re-read after writes: servers can rewrite the resource. Recover specifically from `valid-sync-token`, not arbitrary permission errors. |
| [vdirsyncer synchronization code](https://github.com/pimutils/vdirsyncer/blob/master/vdirsyncer/sync/__init__.py) | Track href, version and identity separately, transact status, guard against unexpected empty stores. Do not maintain a second writable file replica with its own conflict decisions. |
| [Nextcloud Contacts model](https://github.com/nextcloud/contacts/blob/main/src/models/contact.js) and [ICAL.js](https://github.com/mozilla-comm/ical.js) 2.2.1 | Mutate a full parsed component, retaining UID, grouped properties and custom metadata. Reuse the server-side parser, not a third-party UI. The local `vcard.ts` export intentionally drops fields and lacks a DAV UID; it is not an update body. |
| [CardDAV RFC 6352](https://www.rfc-editor.org/rfc/rfc6352), [WebDAV Sync RFC 6578](https://www.rfc-editor.org/rfc/rfc6578), [HTTP preconditions](https://www.rfc-editor.org/rfc/rfc9110#section-13) | Discover capabilities per collection. Handle individual statuses inside 207, token invalidation, partial sync reports and strong ETags. |

## Design notes from the prototype

1. **Connection.** Add Domeneshop in the existing New → Address book chooser. Admin enters the mailbox username and password in a dedicated form; store a separate book-bound secret via Pi Secrets, never extract another Thing's password. Show a collection picker when needed, a read-only preview and the sharing implications before committing. Require the same principal and selected collection on reconnect. The server must validate every discovered URL and read/write target, enforce time and size limits, and disable DAV debug logging. Keep arbitrary hosts out of the preset; a general server option needs its own network trust policy.
2. **Cache.** Keep the existing SQLite search columns, local ID, star, groups and revision. Add one collection record (canonical URL, principal, sync token, optional ctag) and per-contact resource path, UID, strong ETag and full vCard or fetch it just before editing. Never fetch remote photo URLs. A resource path can be reused with a new UID: don't transfer stars or edits to a different person. Treat ambiguous identities or unsupported cards conservatively, not as deletions.
3. **First and subsequent reads.** Bootstrap from an initial sync report where supported, or a complete depth-one ETag listing. Use multiget batches (start at 50, bound total bytes). For later refreshes, use a token when advertised; otherwise compare ETags and fetch just changes. A ctag is a hint, not a write version. Stage all pages before committing; restart from a full inventory on invalid token. Never feed a delta to `database.ts`'s `replace()`: it removes absent entries. Commit changes, explicit removals and cursor together. Hold the previous cache on a broken page, missing response, changed account or suspicious empty result.
4. **Writes.** Keep the current manual Sync action and immediate writes. Require a fresh UID and strong ETag match; new UUID and `If-None-Match: *` for creation, quoted `If-Match` for updates and deletes. Patch only supported fields. Refuse unsafe conversions or missing versions rather than overwriting. Re-read the canonical result before updating SQLite. Do not advance the collection token just because one write succeeded. On 412 keep the user's draft and offer reload or save as a separate contact. On an ambiguous timeout reconcile before retrying; never blindly repeat a write or a delete.
5. **Validation.** The plugin tests use simulated multi-book discovery, token expiry, partial results, stale edits, password replacement, complex cards and read-only access. The implemented client also passed create, refresh, edit, conflict and delete checks against isolated Radicale and SabreDAV fixtures. Webmail visibility still needs checking for each real account. Calendar is unchanged.
