# Android

In the project where you want the phone, choose **+ New → Android device**, give it a name and connect it. Open it from the sidebar like a mailbox. Each device has its own connection. Only human administrators can manage this connection, access private content or send SMS. Choose the project accordingly. Native reads device status, storage, permissions and counts of available content on opening Home or refreshing. No agent tools or background sync.

Use the **gear** for the device’s connection settings. New devices open there automatically.

- **PlainApp** opens the phone’s web UI directly from your browser over LAN HTTPS. It has its own login and permissions, separate from the API token. Switching tabs keeps the web UI open. If the browser blocks the frame, use the open-in-new-tab icon, verify the phone certificate against the saved SHA-256 fingerprint before trusting it, then return and click reload. Allow local network access if prompted.
- **Native** uses the LAN or private `chisel` endpoint. Select Refresh for a new snapshot. Disconnecting the API does not log out the PlainApp browser.
- **Files** lists shared Android storage by name or modification date. Save individual files up to 12 MiB. PlainApp must allow file access. File links and the session key stay on the server.
- **Photos** groups images by date taken. Filter by folder, search, change the sort order or switch to a list. Scroll to load more. Open a thumbnail for a larger preview. Use the arrow keys to navigate, click to zoom, I for details and Escape to return to the grid. Save downloads the original.
- **Audio, Videos and Documents** open from Home with recent files first. Save files up to 12 MiB.
- **Messages** reads conversations on demand, newest first, without changing the phone’s read flags. Choose New SMS or reply to a single number, then review before sending. A receipt means submission, not delivery. Never retry an uncertain send without checking your phone first. Requires SMS access on the phone and in PlainApp.
- **Contacts and Calls** list numbers from the phone. Choose SMS beside a number to compose a text.
- **Notes** lists PlainApp notes with expandable text.
- **Apps** lists installed packages and versions when Android grants access.
- **Feed entries** lists RSS titles and links to the original article in a new tab.
- **Phone clipboard** sends the text you enter to the phone. PlainApp may retain it in clipboard history.
- **Phone dialer** opens the number on Android. Place the call from the phone.

## Pairing

1. Enable browser access and HTTPS in PlainApp. On a Pi on the same LAN enter the phone's private IPv4 address (port 8443). For a paired [Chisel client](../chisel/), use `chisel` (Pi loopback only, port 18443). If already paired over LAN, use **Test and switch to Chisel** in the gear tab; a failed test keeps LAN active. The Pi server, not your web browser, must be able to reach the endpoint.
2. Enter the phone's independently verified HTTPS certificate SHA-256 fingerprint (64 hex digits, colons optional). Not the Chisel fingerprint. The client checks the exact peer certificate on every connection before sending HTTP data. A changed certificate needs fresh verification and replacement credentials.
3. In PlainApp → Connections → API Tokens, create a dedicated API token. Keep it out of chat, shared terminals and logs. Paste either the client ID and token separately or the app's cURL example into the masked token field with the ID blank. The page extracts two headers only and never executes shell commands. The URL in the example is ignored. Use a trusted HTTPS or local Pi page.
4. **Test and save** runs a fixed read-only check before storing credentials together in the Pi vault. **Refresh** makes a new request, not a background poll. **Disconnect** forgets the local credential. To revoke access also delete the token on the phone. Treat the token as potentially granting full PlainApp access.

Development: `npm ci --ignore-scripts`, `npm run check`, `npm test` with the Pi Roam Node version and OpenSSL. Tests use local fixtures only.

## PlainApp UI reference

Use [Plain Desktop](https://github.com/plainhub/plain-desktop/tree/main/src) as the default for layout, controls, workflows and API calls. Adapt its Vue components to Pi Roam’s React and Elanor controls. Home follows `views/app-rail/AppRail.vue`, `views/home/{HomeView,HomeSection,FeatureCard}.vue` and `feature-list.ts`; Photos follows `views/images/ImagesView.vue` and `hooks/media-groups.ts`. The authenticated `/fs` links use the caller’s `c-id` as in `lib/api/file.ts`. See [upstream MIT notice](PLAIN-DESKTOP-LICENSE.md).
