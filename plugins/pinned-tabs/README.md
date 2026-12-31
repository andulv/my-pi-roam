# Pinned Tabs

Keep a chat, mailbox, document, Drive account, terminal or browser in view while you open other things beside it. Desktop only. Pins are remembered per person in this browser.

## Usage

- **Pin** with the pushpin on any tab of a session (Chat, Terminals, Browser, Files, a document), or in the title bar when a mailbox or document fills the page. You can also choose **Keep in view** from a chat's or document's menu in the sidebar, or press `mod+;` then `p`.
- **Navigate as usual.** The pinned pane stays, and whatever you open next (another chat, New, a mailbox, Settings) shows beside it.
- **Two chats side by side:** pin one, then open the other.
- **Unpin** with the same pushpin, the tab's × or **Stop keeping in view**.
- **More than one pin:** the second goes below the first, further ones become tabs. Drag tabs to rearrange, and drag the line to resize. The button after the tabs moves the pinned panes to the other side. A chat starts on the left, anything else on the right.
- Clicking something in the sidebar that is already pinned goes to its pane.

## Good to know

- What you just pinned stays where it is until you leave it. It never shows twice.
- While a pinned chat's own session fills the page, content you click in the sidebar opens in that session's tabs as a preview (double-click the tab to keep it).
- A pinned chat is its messages and message field. Its files, terminals and other side views are pinned separately. Links in it, such as a file or subagent, open its session in the main area.
- Pinning a side view moves it out of its session's tabs. To put it back, unpin it and add it again with **+**.
- Pinned panes belong to the Coding app: Home and full-page apps don't show them, and they return with the Coding app.
- Pinning gives nobody access. If you lose access to something or it is archived, its pane says so.
- Pushpins on a session's tabs need its message field: a read-only session has none.

## Compatibility

Web only, no server part. Pi Roam has no slot for a column beside the main area or for a control on a tab. The plugin draws the column from a sidebar section and finds its places by the page's `data-coding-…` and `data-pane-…` marks (`bridge.ts`, `dock.tsx`, `pin-button.tsx`), and `main-shows.ts` knows the Coding app's address segments. If those change in a Pi Roam update, pins may not show and ordinary navigation continues. Run the page tests after an update.

## Development

```sh
npm install --ignore-scripts
npm run check
npm test
CHROMIUM_BIN=/path/to/chrome npm run test:page
```

`PINNED_WITH=/path/to/plugin,/path/to/another` loads other plugins beside it in the page tests.

The sidebar-section technique follows [Side dock](https://github.com/Narwhai/pi-roam-side-dock), and showing whole chats outside the main area [Tiles](https://github.com/nwyin/pi-roam-tiles). No code was copied.
