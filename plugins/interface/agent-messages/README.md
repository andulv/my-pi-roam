# Agent Messages

Shows each message an agent sends to another session as a row in the sending chat: who it went to, the full text and when it was sent. The name links to that session if you can open it. Long messages start collapsed behind **Show more**. Messages sent before the plugin was installed show too. A send that is running or failed stays a plain activity line.

## Install

Link it into your plugins folder, then press **Apply** on the Plugins page (`scripts/install.py --apply` does both):

```sh
ln -s /my-pi-roam/plugins/interface/agent-messages ~/.config/pi/plugins/agent-messages
```

**Add plugin** and `pi-roam plugin install` don't work for this one. They load it as `dir-agent-messages-…`, which sorts after `agent-to-agent`, so the built-in card stays and no rows show.

## How it works

A finished script keeps only 200 characters of each call's arguments. The full text stays in the sending session's saved tool call, so the row looks it up there by call ID. Nothing is stored, the receiving session is not read, and the lookup answers sends only, to anyone who may read the sending chat. If the saved call is missing, the row shows the cut preview without a time. This is the case for history copied from another session: the copy has the chat entries, not their saved calls.

## When upgrading Pi Roam

- **Keep the folder name and the link.** The row replaces Pi Roam's own card for the send tool, and the plugin whose folder name sorts first wins: `agent-messages` comes before `agent-to-agent`. Pi Roam reports the tool as "contributed twice" in the browser console on each page load. This is expected.
- **Check the saved tool calls.** `worker.ts` reads Pi Roam's `pi.tool` task records. If their shape changes or they are cleaned up, rows fall back to the preview.

## Develop

```sh
npm install --ignore-scripts
npm run check
npm test
```

Tests cover whole and truncated tool arguments. After changing transcript integration, check that a sent message still opens in full after reload.
