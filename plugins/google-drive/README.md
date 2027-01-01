# Google Drive

Google Drive in Pi Roam: connect a Google account, browse its files and edit them in Google's own editors beside the chat, and let agents work with Drive, Docs, Sheets and Slides. Successor of CatHerder's Google Drive browser. No CatHerder installation is needed.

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

A connected account is named after its address, until you rename it. The tree has My Drive, Shared with me and Shared drives. A folder shows its files with owner, date and size: click a heading to sort, a name to open it. **New** makes a folder, document, spreadsheet, presentation or form in that folder, or in the open file's, and uploads files from your computer as they are.

**Keep browsing while you work.** In a session, double-click a file in the list or tree, press **Ctrl/⌘ + Enter** on its name, or choose **Open in new pane** from its right-click or ⋯ menu. The same pane button is beside the address when a file is open. Each file gets a draggable tab with just the Google editor or preview. Reopening a file focuses its tab. Switch tabs, keep browsing or close the Drive browser without closing your files. A single click still opens a file in place. On a standalone Drive page, double-click and the shortcut open the file directly at Google in a new browser tab instead.

A right click or ⋯ on a file offers Rename, Make a copy, Move, Move to trash, Download and Copy link. Select several with their boxes, or with Ctrl and Shift, and drag files onto a folder to move them. In the list, F2 renames and Delete moves to the trash.

The address bar has the Google address of what is open; paste another one, or a file ID, to open that. While a file is open, a button under the message box puts its name and address into your message; agents take either.

The editor in the frame is Google's page, signed in as whoever this **browser** is signed in as at Google, not through Pi. If it asks for a sign-in, sign in to Google in the same browser and allow its cookies for Pi's page (Safari, Brave and strict modes block them). "Open in new tab" always works.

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

Use Node 26.15.1 or newer. Keep `../google-auth/` beside this plugin for the build and tests. Drive’s `.npmrc` makes npm install the local contracts as a physical copy, not a symlink. Repeat the Drive install after editing the shared contracts. Run `npm ci --ignore-scripts` in both folders, then here run `npm run check`, `npm test`, and `npm run test:page` (Chrome or Chromium; `PI_ROAM_SHOTS=<folder>` photographs each step). The tests use a stand-in for Google and need no account. `services.ts` has the services and access levels, `rest.ts` the Drive API, `files.ts` what the view does over either, `mcp.ts` Google's protocol with its [questions](https://developers.google.com/workspace/guides/mcp-elicitation), `docs.ts` the editing by words. Another Google service with an MCP server, such as Calendar, is one entry in `SERVICES`, one in `ACCESS` and its text.
