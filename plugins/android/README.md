# Android

In the project where you want the phone, choose **+ New → Android device**, give it a name and connect it. Open it from the sidebar like a mailbox. Each device has its own connection. Only human administrators can manage this connection, access private content or send SMS. Choose the project accordingly. Native reads device status, storage, permissions and counts of available content on opening Home or refreshing. No agent tools or background sync.

Use the **gear** for the device’s connection settings. New devices open there automatically.

- **PlainApp** opens the phone’s web UI directly from your browser over LAN HTTPS. It has its own login and permissions, separate from the API token. Switching tabs keeps the web UI open. If the browser blocks the frame, use the open-in-new-tab icon, verify the phone certificate against the saved SHA-256 fingerprint before trusting it, then return and click reload. Allow local network access if prompted.
- **Native** uses the LAN or a named Chisel connection. Home shows connection latency, battery and storage. Expand **Device info** for memory, uptime and permissions. Select Refresh for a new snapshot. Disconnecting the API does not log out the PlainApp browser.
- **Files** lists shared Android storage by name or modification date. Save individual files up to 12 MiB. PlainApp must allow file access. File links and the session key stay on the server.
- **Photos** groups images by date taken. Hover or focus a thumbnail to see its size, or open the list for file details. Filter by folder, search, change the sort order or switch to a list. Scroll to load more. Open a thumbnail for a larger preview. Use the arrow keys to navigate, click to zoom, I for details and Escape to return to the grid. Save downloads the original.
- **Audio, Videos and Documents** open from Home with recent files first. Save files up to 12 MiB.
- **Messages → Conversations** opens a list, not an individual chat. Each card shows the participant, the phone’s message count and up to three recent messages, newest first, each with its own local date and time. Click a card for the whole conversation. Use **Load older messages** and **Latest** to navigate. On wide panes, other conversations stay alongside the open chat.
- When PlainApp allows Contacts, Messages looks up names and numbers separately so it need not wait for names. On each page, chats with an unambiguous contact match are grouped together. If there are several numbers, use the number selector in the chat header. Group chats stay separate. The first page of each folder and recent chats stay in memory while Messages is open. Refresh clears those pages and fetches fresh messages.
- **Messages → Folders** lets you browse individual messages in **Inbox**, **Sent**, **Drafts** and **Trash**. Open a row to read it. **Archived** shows PlainApp’s archived conversations. Filter searches the current page only. Browsing does not change read flags, move messages or edit drafts.
- **New SMS** and **Reply** open a composer. Review the number, SIM and text before sending. A receipt means submission, not delivery. Never retry an uncertain send without checking your phone first. Requires SMS access on the phone and in PlainApp.
- **Contacts and Calls** list numbers from the phone. Choose SMS beside a number to compose a text.
- **Notes** shows a preview of each note. Select the row to expand the full text.
- **Apps** lists installed packages and versions when Android grants access.
- **Feed entries** opens the original article in a new tab when you select a linked title.
- **Phone clipboard** on Home sends text to the phone. **Show history** reads PlainApp’s saved entries, newest first, only on request. **Copy here** copies the full entry to the device running your browser. Sensitive previews are hidden until revealed. Enable clipboard access in PlainApp if needed. Use **Refresh** for changes made on the phone. This is not continuous clipboard sync.
- **Phone dialer** opens the number on Android. Place the call from the phone.

## Pairing

1. Enable browser access and HTTPS in PlainApp. Choose how **Pi** reaches the phone:
   - **Local network (LAN)** works without Chisel. Enter a private IPv4 address, a hostname or an HTTPS URL, e.g. `192.168.50.173`, `phone.local:8443` or `https://phone.local:8443/`. Bare hosts default to port 8443; an HTTPS URL without a port uses 443. Names must resolve to a private IPv4 address on Pi. Browser access also requires the browser to reach that IP.
   - **Chisel** lists [paired Chisel connections](../chisel/) available to you in this workspace. Create one in Global or the same project with **+ New → Chisel connection**, then refresh the dropdown. Choose the connection to this phone. Android saves its Pi Thing id and rechecks access and the local port on each operation. Renaming works; removing, hiding or losing access never selects a replacement, even if another connection has the same name.
2. Enter the phone's independently verified HTTPS certificate SHA-256 fingerprint (64 hex digits, colons optional). Not the Chisel fingerprint. The client checks the exact peer certificate on every connection before sending HTTP data. A changed certificate needs fresh verification and replacement credentials.
3. In PlainApp → Connections → API Tokens, create a dedicated API token. Keep it out of chat, shared terminals and logs. Paste either the client ID and token separately or the app's cURL example into the masked token field with the ID blank. The page extracts two headers only and never executes shell commands. The URL in the example is ignored. Use a trusted HTTPS or local Pi page.
4. **Test and save** runs a fixed read-only check before storing credentials together in the Pi vault. **Refresh** makes a new request, not a background poll. **Disconnect** forgets the local credential. To revoke access also delete the token on the phone. Treat the token as potentially granting full PlainApp access.

To change the connection, keep the certificate unchanged and leave the client ID and token blank. **Test and switch connection** uses the saved credentials and keeps the original settings if the check fails.

Development: `npm ci --ignore-scripts`, `npm run check`, `npm test` with the Pi Roam Node version and OpenSSL. Tests use local fixtures only.

## PlainApp UI reference

Use [Plain Desktop](https://github.com/plainhub/plain-desktop/tree/main/src) as the default for layout, controls, workflows and API calls. Adapt its Vue components to Pi Roam’s React and Elanor controls. Home follows `views/app-rail/AppRail.vue`, `views/home/{HomeView,HomeSection,FeatureCard}.vue` and `feature-list.ts`; Photos follows `views/images/ImagesView.vue` and `hooks/media-groups.ts`. Clipboard follows `views/clipboard/PClipboard.vue` and `components/ClipboardItem.vue`. File and contact rows follow `components/CollectionItemLayout.vue` and `views/contacts/ContactListItem.vue`. Messages follows `views/messages/{MessagesSidebar,MessageListItem,MessageChatHeader,MessageChatList,MessageChatBubble}.vue`, `hooks/contacts.ts` and `lib/contact/name-resolution.ts`. The authenticated `/fs` links use the caller’s `c-id` as in `lib/api/file.ts`. See [upstream MIT notice](PLAIN-DESKTOP-LICENSE.md).
