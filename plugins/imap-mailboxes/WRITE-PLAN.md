# IMAP Mailboxes — implementation plan for organizing mail

**Status:** Implemented behind a per-mailbox switch. Local checks passed; live provider trials outstanding.

**Goal:** People and authorized agents can create folders and subfolders, move selected messages, and move messages to Trash. Changes appear locally immediately. With automatic refresh on, sync starts two seconds after the last edit; manual-only mailboxes wait for Refresh. A clickable indicator explains outstanding local changes.

Keep the existing stack: **Maildir for storage, Notmuch for search, mbsync for synchronization**. Use one mbsync invocation per refresh. Do not infer a server deletion from a missing local file.

**Label stores:** The default copy-and-flag move below assumes independent folders. For Gmail, use the same reader, permission gate, folder creation, read flags, folder rename and move selection, but `Sync Pull PushFlags` and `Create Both` without message upload. Use native IMAP `UID MOVE` for moves including Trash, then reconcile with a pull. See [Gmail §3](GMAIL-PLAN.md#3-add-the-reader-and-sync-path).

## 1. Add single-pass write support

In `sync.ts`, keep the current pull-only configuration as the default. Add an opt-in organizing mode per mailbox with these channel settings:

```ini
Sync Pull PushNew PushOld PushFlags
Create Both
Remove None
ExpungeSolo Near
CopyArrivalDate yes
```

Keep the existing stores, folder mapping, sync state, credentials and scheduler. The only change to deletion handling is pushing explicit flag changes, not disappearing files.

- **No `PushGone`, unrestricted `Sync Full` or remote expunge.** `Remove None` prevents propagation of folder removals. Test these settings in the generated configuration. As with other Maildir clients, `PushFlags` trusts local flag changes, including `T` → IMAP `\Deleted`. Missing files and deliberately flagged files are different.
- Keep the current `ExpungeSolo Near`. If the server refuses the flag change, the local `T` file remains for mbsync to retry. When the server copy is gone, mbsync can remove the local source. No application cleanup pass. `PushOld` retries failed uploads.
- In `process.ts`, check the existing mbsync stderr capture for explicit command failures (`returned an error`, `refuses to store`) even on exit 0. Do not treat ordinary warnings as failures. Return a sanitized error, keep changes pending and say that some changes may already have applied. Never expose raw stderr.

The server or another client decides when to expunge. Until then originals may occupy space or appear as deleted in other clients. Verify this in actual webmail; the fixture demonstrates mbsync behavior, not provider policy.

## 2. Implement local operations once

Add `organize.ts` for Maildir operations, called by `server.ts`. Reuse the existing per-mailbox busy checks so refresh, account changes and local edits never overlap. Return a busy error rather than building a queue.

- **Create folder:** Accept a mailbox-relative folder name such as `Accounting/2026`. Create missing Maildir levels with `cur`, `new` and `tmp`. Reject traversal, reserved Maildir components and paths outside this mailbox. Use the folder names returned by `folders()` (including the existing local `Inbox` mapping).
- **Move:** Accept 1–100 explicit Message-IDs and one source folder. Resolve each ID internally with Notmuch and select the physical copy in that folder. Reject same-folder moves, missing copies and ambiguous matches. Copy into the destination's `tmp` with a fresh unique name and no old folder UID. Preserve the source mtime (`utimes`) for `CopyArrivalDate` and publish in `cur` with the original flags minus `T`, without overwriting another file. Only then mark the source `T` in its own `cur`. The original server arrival date may be unavailable for messages downloaded before `CopyArrivalDate` was enabled.
- **Trash:** Call the same move function with the mailbox's configured Trash folder. Let the human administrator select an existing folder; do not guess localized names. If unset, explain how to select it. Moving out of Trash restores a message. No permanent delete.
- **Index:** Set `ignore=/.*:2,[a-zA-Z]*T[a-zA-Z]*$/` in Notmuch's `[new]` section for organizing mode. Run `notmuch new` once per changed batch. This excludes the `T` source filename, not the shared Message-ID. Add a small local regression test: start with an indexed message, move it, reindex and check source count 0, destination count 1, unchanged read status. No UI-only filtering.

Return the number changed and any per-message failures. Keep successful changes even when part of a batch fails. No IMAP UIDs or filesystem paths in the public API.

## 3. Share one API between UI and agents

Define the methods and an **Organize** permission in `contract.ts`. Implement them in `server.ts`; expose thin agent wrappers in `worker.ts`. The UI calls the same methods directly. Agent calls also supply the existing `mailbox` thing ID.

| Method / tool | Arguments | Access |
| --- | --- | --- |
| `folders` | none | Read |
| `status` | none; expose only sync details to agents | Read |
| `create_folder` | `folder` | Organize |
| `move` | `from`, `to`, `messages: string[]` | Organize |
| `trash` | `from`, `messages: string[]` | Organize |

Keep existing Notmuch read tools unchanged. Use search to find IDs, not a live query as a write target. Organize includes Read, not account management. Enabling the switch explicitly opts in Editors and Admins, including agents with inherited access. Viewers and Participants stay read-only. Keep enabling writes, selecting Trash, configuring credentials and manual refresh under human Manage access for v1.

## 4. Show changes and sync status

- In `web.tsx`, add **New folder**, message selection, **Move to…** and **Move to Trash**. Start with individual messages and batches from one known folder. In All mail or threads, require an explicit source copy instead of moving every matching copy. Show controls only when enabled and permitted.
- Extend `history.json` with a compact summary of local changes since the last successful refresh, grouped by action, source and destination with counts. Persist after local changes, before indexing. Older history files default to no pending changes. This is display data, **not a replay queue**.
- Show a clickable pending count beside Refresh. Show details, last successful sync, current progress or error, and the existing Refresh action where permitted. Keep changes visible across reloads, restarts and failed refreshes. Clear them only after mbsync and indexing both succeed. A local reindex alone does not count as a sync.
- Keep the current refresh interval and manual-only option. Do not mark mail read on open.

## 5. Try it on the servers we use

- [x] Verified the plugin, server and UI during development. See [Development](README.md#development) for current checks.
- [ ] Start with one existing Domeneshop account and two selected, nonessential messages. Create a folder and subfolder in Pi, move the messages there and refresh. Check the pending indicator in Pi. In webmail, check that the destination is usable and whether originals disappear, show as deleted or still look like ordinary duplicates.
- [ ] Move one message to Trash, refresh and check webmail. Move both messages back to their original folders and verify after refresh. Do not empty Trash.
- [ ] Repeat on the actual Microsoft account when connected. Fix problems observed on each provider. No new test server or simulated failure suite required.
- [x] Update `README.md` and `CHANGELOG.md`. Document that moves re-upload the message and are not atomic: a server can hide or expunge the flagged original before the destination upload succeeds. `PushOld` helps retry but does not guarantee recovery.

**Out of scope:** another IMAP client, two-pass sync, debug-output parsing, deletion preflights, a transaction journal, backup or host administration, permanent deletion, folder rename/removal, composing and sending.
