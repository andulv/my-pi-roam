# CatHerder — My Pi Roam

Docker setup, plugins and tools for running independent Pi Roam instances. The host and each instance use separate Git checkouts of this repository. Only code belongs in Git, not accounts, keys or working files.

## On the Docker host

```sh
git clone https://github.com/andulv/my-pi-roam.git pi-roam-server
cd pi-roam-server
./deploy.sh build
./deploy.sh create pi-0 8799
./deploy.sh link pi-0
```

To upgrade, run `git pull --ff-only`, then `./deploy.sh build` for the latest Pi Roam, then `./deploy.sh upgrade pi-0` or `./deploy.sh upgrade --all`. This starts even stopped instances. For prerequisites, existing installations, private backups and optional mounts see [Deployment](docs/DEPLOYMENT.md).

## Inside an instance

`create` and `upgrade` install the plugins. To check a running Pi, run `python3 /my-pi-roam/scripts/install.py`. To install missing plugins and update external plugins, add `--apply`. Use only trusted checkouts and upstream sources: plugins run as the Pi user. No accounts or credentials are installed. Sign in as owner and connect a model provider to use an agent. Never send credentials in chat.

### Finish setup with a welcome session

When a person asks you to set up a **new instance**, do the following after verification succeeds. Skip this for maintenance, retries and upgrades. The installer itself never creates sessions.

1. Check for **Welcome to CatHerder** in the current project or workspace. Don't duplicate it. If absent, use `pi__sessions__session__make` there, inheriting the current privacy defaults. Do not broaden sharing to make this work.
2. Use `pi__agent_to_agent__messages__send` to ask the **new session's agent** to follow the welcome instructions below. Browser tabs belong to the conversation that opens them. Include the verified plugin count and any warnings. Do not send credentials or login links.
3. Tell the person where to open the session. If you can't create or message it, give the welcome in the current chat instead. If a session was created but couldn't be messaged, suggest opening it and asking: “Read the welcome instructions in `/my-pi-roam/README.md` and show me around.”

### Welcome instructions (for the receiving agent)

Do not reinstall plugins or create another session. Run `python3 /my-pi-roam/scripts/install.py` without `--apply` to check status. In this conversation, use `rolandkakonyi__browser__tools__new` to open `https://github.com/andulv/my-pi-roam#catherder-plugins` beside chat. If the pane isn't visible, suggest **+ → Browser** and **Install Chromium** if prompted. Do not sign in or grant permissions for the person.

Write a short, user-facing welcome **in this session**. Use the example below, adjusted for the actual verification and browser results. Don't claim an account is connected just because its plugin loaded. Report any failures. Do not send the welcome back as an agent-to-agent reply.

> **Welcome to CatHerder!** The plugins are enabled. Agent Messages, Chat Bylines, Compact Layout, Document Typography, Response Formatting, Session Content and Session Icons work automatically. OpenUI adds interactive cards in chat and lets you answer questions in chat or the Inbox. Alt-click a chat or document in the sidebar to open it beside the current view with Tiles, use `/tree` to explore a conversation, or open **+ → Browser** to browse alongside Pi. Subscriptions (**+ → Subscriptions**, or **Open subscriptions** in the command menu) shows every provider's quota in one panel, through your existing provider sign-ins: each window's used share against its time elapsed, its reset time and the credit left; the composer's footer keeps the current provider's limits at hand.
>
> **Optional connections** — choose a workspace whose members should have access before adding accounts:
>
> - **Android:** In your project, choose **+ New → Android device**. Pair the phone with a dedicated token in its settings (gear), then open Native for Home, Files, Photos and Messages.
> - **App registrations:** For Google or Microsoft sign-in, an admin creates a named [Google](plugins/pim/google-auth/) or [Microsoft](plugins/pim/microsoft-auth/) app registration in **Settings → + New**. Use Global to share it or a project for a narrower audience. Each account signs in separately.
> - **Calendar:** Settings → + New → Calendar. Choose Local, Google Calendar or Microsoft 365 / Outlook.com when creating it.
> - **Chisel:** Choose **+ New → Chisel connection** in Global or a project. Name it and pair it in Settings. See [client setup](plugins/integrations/chisel/).
> - **Contacts:** Settings → + New → Address book. Choose Local, Google Contacts, Outlook or CardDAV and finish setup before **Make**. The source is fixed unless you **Convert to local**.
> - **IMAP Mailboxes:** Settings → + New → Mailbox. Choose Gmail (registered application or Google app password), Microsoft sign-in or other IMAP. People and agents with Read can search local mail from any provider. Editors can organize mail and collaborate on drafts.
> - **Google Drive:** use separate Google app registrations for people and AI agents. Users choose **+ New → Google account**, select the access they want and sign in with their own Google account.
> - **Z.AI Tools:** open Global Settings → Z.AI Tools, save your API key there and select Search, Reader or Zread.
> - **Provider Tools:** Settings → Agent tools → Provider Tools. Hosted search is opt-in and may incur charges.
>
> Enter secrets only in the relevant settings or sign-in forms, never in chat. Which integration would you like help setting up first?

Installation reproduces the plugin set, not personal preferences, session defaults, workspaces, accounts or past conversations.

## CatHerder plugins

We develop these plugins here. Each name links to its source and setup instructions.

| Plugin | What it does |
| --- | --- |
| [Agent Messages](plugins/interface/agent-messages/) | Shows the messages an agent sends to other sessions in its own chat, in full, with a link to the recipient. |
| [Android](plugins/integrations/android/) | Browse shared storage, photos and phone libraries, read and send SMS, and use the phone clipboard and dialer over pinned HTTPS on the LAN or through [Chisel](infra/chisel/). |
| [Calendar](plugins/pim/calendar/) | Local appointments with month, week, day and agenda views, iCalendar exchange and optional Google Calendar or Outlook connections. |
| [Chat Bylines](plugins/interface/chat-bylines/) | Adds sender names, local timestamps and model details to chat messages. |
| [Chisel](plugins/integrations/chisel/) | One independent Chisel client and loopback TCP forward per connection in Global or a project. |
| [Compact Layout](plugins/interface/compact-layout/) | Adjusts horizontal pane spacing. Choose 0–16 px in Your settings → Preferences → Appearance → Pane inset (default 4 px). |
| [Contacts](plugins/pim/contacts/) | Independent Local, Google Contacts, Outlook and CardDAV address books with vCard exchange. |
| [Document Typography](plugins/interface/document-typography/) | Uses the chat typeface for Markdown files and live documents. |
| [Google App Registrations](plugins/pim/google-auth/) | Stores named OAuth clients for people or AI agents, separately from account grants. |
| [Google Drive](plugins/pim/google-drive/) | Opens Drive files beside chat and gives agents tools for Drive, Docs, Sheets and Slides. |
| [iCloud](plugins/pim/icloud/) | Browse iCloud Photos, Drive, Notes, Reminders and Calendar. |
| [IMAP Mailboxes](plugins/pim/imap-mailboxes/) | Reads and searches IMAP mail locally, with drafts, organizing and role-based sending. |
| [Microsoft App Registrations](plugins/pim/microsoft-auth/) | Stores named Microsoft Entra Web clients for Mail, Calendar and Contacts, separately from account grants. |
| [OpenUI](plugins/tools/openui/) | Shows inline comparisons, drill-downs and forms. Agents can wait for decisions in chat or the Inbox. |
| [Subscriptions](plugins/tools/subscriptions/) | Shows every AI provider's quota, reset times and prepaid credit in one panel: a pane in a session, the composer's footer and a panel from anywhere. |
| [Provider Tools](plugins/tools/provider-tools/) | Controls provider-hosted tools by workspace or session, currently OpenAI and Anthropic web search. |
| [Response Formatting](plugins/interface/response-formatting/) | Renders inline web citations and preserves Claude Markdown layout. |
| [Session Content](plugins/interface/session-content/) | Shows session activity, usage and a navigable table of contents. |
| [Session Icons](plugins/interface/session-icons/) | Starts every sidebar session with a chat bubble, so sessions stand out from places and things. |
| [Z.AI Tools](plugins/tools/zai-tools/) | Connects Z.AI web search, reader and Zread through MCP. |

## Third-party plugins

| Plugin | Installed from | What it does |
| --- | --- | --- |
| Pi Roam Browser | [Local fork](plugins/integrations/browser/) of [badlogic/pi-roam-browser](https://github.com/badlogic/pi-roam-browser/tree/f040fe8bdffbe760af37e66709c480111f3964e2) | Provides a shared Chromium browser beside chat. |
| Session Tree | [kanker2/pi-roam-session-navigation](https://github.com/kanker2/pi-roam-session-navigation) via Git | Browses, labels and branches conversations with `/tree`. |
| Tiles | [nwyin/pi-roam-tiles](https://github.com/nwyin/pi-roam-tiles) via Git | Arranges chats, documents and tools side by side or in tabs, with saved layouts. |

## Authentication

See [authentication](docs/AUTH.md) for registration ownership, account permissions and provider setup.

## Maintaining the plugin list

Every `plugins/<group>/<plugin>/plugin.json` is discovered automatically. Keep related plugins together: `pim` for accounts and personal information, `interface` for UI, `integrations` for devices and browser, and `tools` for agent and provider tooling. Add other upstream Git sources to [external-plugins.txt](external-plugins.txt), one per line. Update the tables above; see [contributing](CONTRIBUTING.md) for naming and tests.

## Private recovery (separate from Git)

For ongoing online backups, use Pi Roam Backup Settings and store the vault recovery key separately. Native backups use `pi-roam restore --from <folder>` into a new Pi. The following scripts use a different format for offline Linux snapshots.

1. Secure the vault recovery keys separately first. From an **external terminal**, stop all Pis and other writers (including browser processes); prevent automatic restart. The script checks `pi-roam list` and refuses running or unknown instances. Use the default Linux data location under `$HOME/.local/share/pi`, not custom XDG paths or `--dir`.
2. Set `export GPG_TTY=$(tty)` in an interactive terminal with GnuPG and pinentry. Run `scripts/backup.sh /private/off-device/pi-2026-12-30.gpg` with a new absolute destination in an existing private directory. Choose a strong passphrase and store it separately. Restart Pi normally. The archive includes the whole `~/.local/share/pi/` tree **except vault key directories**, `~/.config/pi/` if present and the `/my-pi-roam/` mount including Git and dependencies. It can be large and highly sensitive. It excludes external projects, host policy, installed application and external symlink targets.
3. Test with `scripts/restore.sh /private/off-device/pi-2026-12-30.gpg /private/new-stage` using only your own trusted archive. Use private encrypted storage with space for both compressed and extracted plaintext. It requires a new staging directory, checks the main SQLite store and never replaces a live home. Remove staged plaintext securely when finished, including after failures.
4. For same-layout recovery, use an empty replacement home at `$HOME` (`/home/node` in the Docker deployment), same Pi version, user and host environment, with Pi stopped. Inspect staged files and absolute links, then copy `my-pi-roam/` from staging into the empty `/my-pi-roam/` mount with `cp -a /private/new-stage/my-pi-roam/. /my-pi-roam/`. Copy the staged `.local/` and `.config/` (if present) into the empty `$HOME` directory, preserving permissions. Restore vault access separately or reauthenticate. Start Pi and verify workspaces, plugins and sign-ins before retiring the original. Never merge database files with an existing instance.
