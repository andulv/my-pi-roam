# Google Drive

Each Google account is a Pi Roam Thing. Browse and edit files without a chat, or give agents access to Drive, Docs, Sheets and Slides. The two grants are independent.

## Connect an account

**Upgrading from Google sign-in?** Make new registrations, import each Google OAuth client JSON again, then reconnect your accounts. Pi does not migrate the old client slots or grants, and Drive does not fall back to them.

1. Install or enable [Google App Registrations](../google-auth/) to sign in. Drive can load without it: account settings remain available, but you can’t connect or use a saved sign-in.
2. In the place whose sessions need the account, choose **+ New → Google account**. Check who has access first: anyone who can read the account can read its files through Pi.
3. Choose a registration for the Drive view, agents or both. The account’s manager needs **Use** on each registration. The site admin normally sets up two registrations under **Global → Settings → Things**. If a registration is missing, ask your admin for access and reopen the account. You don’t need a client JSON file to connect your own account. Each account gets its own grants, even if several use the same registration.

   | For | Google OAuth client | Access |
   | --- | --- | --- |
   | Drive view | Not marked for AI agents | Browse and organize all files through the Drive API, undo trash and upload files of any size. This grant never enables agent tools. |
   | Agents | Marked for AI agents | Choose Drive, Docs, Sheets and Slides access through Google’s MCP servers. **Organize Drive** is off initially: without it agents can organize only files Pi created. |

4. Continue to Google. For both, use separate client IDs and choose **the same Google account** on both consent pages. Desktop clients work for either purpose only on local HTTP loopback. For remote sign-in use Web clients. Register the extra redirect on the view client to go straight from the first consent page to the second. See [client setup](../google-auth/#where-google-sends-the-browser) for exact addresses. You can also connect one first and use **Add access…** later.

With only an agent registration, the view uses the same MCP access as agents: uploads up to 8 MB, a question before each file goes to the trash, and no restoring from Pi.

## Reconnect or disconnect

Drive checks the saved registration and the connecting person’s permissions even when it has a cached token. If the registration or plugin is unavailable, check that it’s enabled and still visible, and that the person can still manage this account and use that registration. Updating the secret or redirects on the **same registration** keeps existing grants. Drive renews on next use instead of reusing cached access. If an update interrupts a sign-in, start that sign-in again. Switching registrations or replacing an expired or revoked Google grant requires a new sign-in.

**Disconnect** in the account’s Settings clears only this Drive instance’s local grants and cached access for the view and agents. It doesn’t delete files, remove the registration, disconnect another instance or revoke consent at Google. [Removing access at Google](https://myaccount.google.com/connections) can affect every connection you authorized in the same Google Cloud project.

## Use

| Action | Result |
| --- | --- |
| Click a name, paste a Google URL or enter a file ID | Navigate in **Google Drive**. The Pi address links to this file or folder; Back retraces navigation. |
| Double-click a file, press **Ctrl/⌘ + Enter** on its name, or choose **Open in new tab** | Open an editor or preview inside this account without changing the browser’s address. Reopening focuses the same tab. |
| Drag a tab to an edge / onto another tab bar | Split / regroup. Once split, new files open beside the browser. In Tiles, drag the **account** tab to move the entire layout. |
| **Open in Google** | Open a separate browser tab. Embedded editors use the Google sign-in and cookies of your browser, not Pi’s grant. |
| **New** | Create a folder, document, spreadsheet, presentation or form, or upload files, in the current folder. |
| Right-click or **⋯** | Rename, copy, move, trash, download or copy a link. Select several with checkboxes, Ctrl or Shift. Drag onto a folder to move. F2 renames; Delete moves to trash. |

A session’s message box can insert the focused file’s name and link. The account and its tabs belong to Drive, not the session.

### What survives navigation?

| Lifetime | State |
| --- | --- |
| While mounted (`keepMounted`) | Google editor frames, listings and selection. A remount can reload Google’s editor. |
| Same page (`pageSlot`, per workspace and account) | File tabs, split layout, focus, expanded folders, scroll positions and unfinished address. A link or Back takes precedence over the last location. |
| After reload | The primary address, plus stored display preferences per account: sort, tree visibility and width. No secondary file tabs or listings in browser storage. |

## Agents

Tools are in `catherder__google_drive__account` once an account on the session’s path has agent access. They are Google's own, under Google's names and descriptions, read from its servers when Pi starts, so they stay current by themselves. A session whose role on the account is Viewer gets only those that read. On top:

| Tool | For |
| --- | --- |
| `outline_doc` | A document as one line per paragraph, with positions |
| `edit_doc` | Edits by words: replace, insert Markdown after a paragraph, remove. All in one change or none, refused if somebody else wrote meanwhile |
| `save_file`, `upload_file` | Between Drive and the machine the agent works on, up to 8 MB |

Google decides what a person has to confirm: sharing, trashing, changing files others see, and for company accounts reading files from outside. Its question appears in the chat and the Inbox with the choices it offers, and the call waits, also over a restart. "Always allow" is kept at Google for 90 days ([manage](https://studio.workspace.google.com/settings)). Changes to your own unshared files run without a question; a file's version history has the state before.

Not possible through Google's interface: creating a table of contents, page number fields, permanent deletion.

From 1 February 2027 Google's [Workspace AI Tools Addendum](https://workspace.google.com/terms/ai-tools) requires AI agents to use its MCP servers or its command line tool instead of the REST APIs, except where a Workspace administrator certifies internal use. The free tier has 5,000 requests a day per project and product.

## Privacy

Pi Secrets stores refresh tokens under each Google account and the client secret under its registration. Access tokens stay in server memory. No token or stored secret is sent to the page, a session or a log. File contents aren't stored, except where an agent's answer or a saved file keeps them. Agents with a shell on the machine Pi runs on can reach Pi's own data; that is Pi's limit, not one this plugin can close.

## Work on it

Use Node 26.15.1 or newer. Keep [Google App Registrations](../google-auth/) beside Drive. Run `npm ci --ignore-scripts` in both directories. Repeat the Drive install after changing the shared contracts: `.npmrc` installs a physical copy.

| Command | Purpose |
| --- | --- |
| `npm run check` | TypeScript, Biome and Pi Roam plugin checks. |
| `npm test` | Offline examples: granted scopes, shortcut vs target IDs, ambiguous and overlapping Docs edits, UTF-16 offsets and paragraph boundaries. No Pi, Chromium or network. |
| `npm run test:page` | Optional, after changing layout or account binding. One temporary Pi and Chromium (`CHROMIUM_BIN`), local Google responses. Verifies native split/tab behaviour, rejection of cached access after registration deletion and closing editors on disconnect. |

`drive.tsx` owns primary navigation, `drive-layout.tsx` the account’s `PaneLayout`, and `browse-state.ts` scroll and sizing. `files.ts` maps both the Drive API (`rest.ts`) and Google’s agent tools (`mcp.ts`) to the same file operations. `docs.ts` plans document edits.
