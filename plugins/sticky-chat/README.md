# Sticky Chat

Use the pushpin beside **Chat** to keep your conversation in view when you click a mailbox, document or another accessible content item in the Coding sidebar. Off by default, remembered per session and person in this browser.

## Usage

- Pin Chat in a desktop session. Ordinary sidebar clicks on content available to this session open a preview in Pi Roam's side pane, or focus its existing tab. Double-click a preview tab to keep it. Unpin to return to normal full-page navigation.
- Changing session or project, settings links, modified clicks, context menus, and mobile navigation retain their normal behavior. This doesn't grant access or move anything. It does not pin arbitrary panes or keep two sessions open.
- Uses Pi Roam's native placement rules; in a custom layout, keep Chat in its own group and the content tabs together in another group. It does not prevent dragging, closing or zooming panes.

## Compatibility

Web only. Uses the session composer extension, the native session-side opener and a stored page slot. The built-in Coding sidebar and Chat tab don't have per-click or inline-action extension points; the small bridge in `bridge.ts` relies on their data attributes. If those markers change it leaves ordinary navigation alone. No edits to Pi Roam or to individual content plugins.
