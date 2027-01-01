# Contacts: what to borrow from other PIMs

**Decision:** the book is the unit of storage, sharing and consent. Never ask which account an edit goes to after someone has finished typing. Make it visible before they start. Keep the list useful without opening an editor. Reuse the Pi host's controls, the mailbox's layout conventions, an existing vCard implementation and the registration services rather than embedding another application's UI.

| Reference | Useful pattern | What Contacts does |
| --- | --- | --- |
| [Thunderbird address book](https://blog.thunderbird.net/2022/06/thunderbird-102-released-a-serious-upgrade-to-your-communication/) and [keyboard reference](https://support.mozilla.org/en-US/kb/keyboard-shortcuts-thunderbird) | Navigate a directory, see contact details and act without opening a separate window. | A compact list and reading pane; scoped shortcuts, visible controls and a narrow single-pane view. The shortcuts are ours, not a copy of Thunderbird's bindings. |
| [Nextcloud Contacts](https://docs.nextcloud.com/server/stable/user_manual/en/groupware/contacts.html) | Address books, groups and portable vCard files serve different purposes. | A Thing is a book. Groups filter entries in the same book; vCards move data explicitly. No extra top-level account browser. |
| [GNOME Contacts](https://help.gnome.org/gnome-help/contacts-link-unlink.html) | A unified person may represent multiple records. Linking needs an unlink operation. | Show possible duplicates by email inside a book. Do not automatically join two identities, especially across different access boundaries. |
| [vdirsyncer](https://vdirsyncer.pimutils.org/en/latest/config.html) | Conflict resolution is explicit. Labels do not map uniformly to vCard categories. | Keep immutable local IDs, separate provider IDs and revisions; reject stale writes. Stars and groups stay local to the book. |
| [Pi Roam IMAP Mailboxes](../imap-mailboxes/) | A small toolbar, live list and details with settings kept out of the reading path. | Use the same theme tokens, teal selection, sizing, host icons, `thingPage`, `useAction`, `SignInForm`, role checks and app registrations. No separate UI framework, embedded webmail or global shortcut listeners. |

## Creation, updates and conversion

`BookDraft` checks that a person can create an address book in the destination workspace. The workspace draft name routes Google and Microsoft sign-in; it is not a credential. Pi Auth holds the result for the person as a temporary, single-use attempt. CardDAV uses the same mechanism after discovery. Only the attempt ID, the source and, for CardDAV, the opaque collection ID cross the Make boundary.

`making` checks the attempt against the requested source and workspace, obtains the initial snapshot, and binds the saved credential to the new book. Failure aborts creation. The provider integrations refuse to renew a draft grant: renewal requires management access to the saved book. Local creation uses neither provider integration. Older unfinished books retain their chosen source until setup completes.

Conversion is a local operation, not a final sync. It retires the credential and keeps the cached contact IDs, fields, groups and favorites. A SQLite transaction removes the account, sync state, remote references and read-only flags. It also changes the source and contact revisions so drafts from before conversion cannot write through the old connection. To sync again, create another book.

## Components and sync choices

- [ICAL.js](https://github.com/mozilla-comm/ical.js) (MPL-2.0), used unmodified on the server, handles structured vCard fields, line folding and escaping. The plugin maps only the supported contact fields. This avoids a hand-written vCard parser and keeps it out of the browser bundle.
- [Google People connections](https://developers.google.com/people/api/rest/v1/people.connections/list) supports incremental sync, but tokens expire after seven days and writes can take minutes to propagate. [UpdateContact](https://developers.google.com/people/api/rest/v1/people/updateContact) expects the contact source etag and a field mask. The adapter fetches only saved contact sources and patches changed fields, preserving the rest of a modified collection. Delete has no atomic etag parameter.
- [Graph contacts](https://learn.microsoft.com/en-us/graph/api/resources/contact?view=graph-rest-1.0) have fixed phone slots and folder-scoped [delta](https://learn.microsoft.com/en-us/graph/api/contact-delta?view=graph-rest-1.0). The adapter follows validated Graph page links, preflights `changeKey` and sends `If-Match` if an etag is supplied. It cannot guarantee compare-and-swap if the service does not enforce it.
- For personal-sized Google and Outlook books, a manual full refresh plus immediate writes is simpler to reason about than replaying an offline queue. Download all pages before changing SQLite. For large books the next step would be per-source incremental checkpoints committed atomically with changed records, explicit tombstones, expiry recovery and provider backoff. Avoid auto-refresh right after writes.

## CardDAV and future extension points

`providers.ts` returns `list`, `save` and `remove` over a `Remote` containing a stable provider key, opaque version and common fields. A new provider needs a matching auth binding and changes to the contract, picker and adapter factory. For CardDAV, see [Domeneshop checks, tsdav experiments, sample code and the sync design](CARDDAV.md). Keep the complete source vCard for partial updates; exporting only the UI fields over an existing server card would erase unknown properties. Keep credentials separate per book and document which discovery hosts receive them.

If Mail later needs recipient completion, add a narrowly scoped, permission-checked address lookup that returns names and addresses only. Do not read another plugin's SQLite files or grant mailbox readers automatic access to notes and phone numbers.
