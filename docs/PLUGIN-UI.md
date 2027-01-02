# Plugin UI: who owns what?

**The resource owns its content and working context. The host owns its placement. A chat session should only be a dependency when the functionality itself is conversation-specific.**

See [Pi Roam UI architecture](pi-roam-ui.html) for the host APIs and [development principles](../CONTRIBUTING.md#development-principles) for the simplicity rule.

| Decision | Use |
|---|---|
| Open an independent resource | `thingPage()` with a main view. Same behaviour in Coding, Tiles and standalone. Do not inspect the host to decide how to open content. |
| Work with several items inside one resource | A nested `PaneLayout` only when useful. Coding or Tiles places the outer Thing; the plugin owns the inner tabs and splits. An inner route is not another outer tile. |
| Add a conversation-specific tool | `sidePart()` for a session pane, `composerPart()` for composer actions. Keep chat shortcuts separate from resource navigation. |
| Switch tabs or remount | `keepMounted` helps with switching. Use in-memory `pageSlot()` and `usePageSlot()` for working context that must survive remounts. Scope by workspace and Thing, and bind edits to their original source and revision. |
| Retain data | Component state for transient UI, stored slots for deliberate preferences, server for durable work. Reload current records by ID. Do not put sensitive working copies or credentials in browser storage. |
| Act on visibility | `usePaneShown()` refers to the nearest grid. In nested grids, check both levels before a visible-only action such as marking mail read. Size the UI to its container. |

## PIM

- [Mailbox](../plugins/imap-mailboxes/mail-layout.tsx) and [Drive](../plugins/google-drive/drive-layout.tsx) own their internal layouts. Drive's optional chat mention shortcut does not control where files open.
- [Calendar](../plugins/calendar/web.tsx) and [Contacts](../plugins/contacts/web.tsx) use single views. A detail or editor does not by itself justify a tab system.

## Deferred UI review

| Plugin | Revisit |
|---|---|
| [Subscriptions](../plugins/subscriptions/web.tsx) | Separate the global quota overview from the conversation gauge. Decide between one modal everywhere and an independent Thing. Review the agent close command: [its helper](../plugins/subscriptions/pane-close.ts) assumes Coding's `side:` IDs, not Tiles' `part:` IDs. |
| [Session Content](../plugins/session-content/web.tsx) | Looks up transcript frames in the page DOM and injects a toolbar through portals. Check for a native transcript extension point before changing it. |
| [Chat Bylines](../plugins/chat-bylines/web.tsx) | Uses `AnswerFoot` and `composerPart()` but also observes and edits host markup. Check which labels can use native contributions instead. |
| [iCloud](../plugins/icloud/web.tsx) and [Android](../plugins/android/web.tsx) | Check whether navigating away and back restores library, folder or device location. Avoid storing media or credentials. |
| [Browser](../plugins/browser/web.tsx) | Session and conversation scope is intentional for agent browsing. Keep it unless independent browsing becomes a separate requirement. |
| [Session Icons](../plugins/session-icons/rail.css) and [Compact Layout](../plugins/compact-layout/layout.css) | Host CSS selectors are an intentional dependency for styling. Recheck after host markup changes. |
