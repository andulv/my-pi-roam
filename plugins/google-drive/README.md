# Google Drive

Google Drive in Pi Roam: connect a Google account, browse its files and edit them in Google's own editors beside the chat, and let agents work with Drive, Docs, Sheets and Slides. Successor of CatHerder's Google Drive browser. No CatHerder installation is needed.

## Set up once

An admin of Pi opens **Google sign-in** (Settings of Global → Things; an account that isn't connected yet links there) and gives Pi an OAuth client: the JSON file Google lets you download.

- **One Google account.** [Google's quick setup](https://console.cloud.google.com/auth/overview/personal?apis=ws,wsmcp,tasksmcp&clientType=desktop&isAgent=true) makes the client on one page: APIs, type and the mark for agents are chosen already. No app review, no test users. It works for that account alone.
- **Several accounts or people.** In a Google Cloud project, turn on the Drive, Docs, Sheets and Slides APIs **and** their MCP services (the page links to both in one step), set up the consent screen, and create a client. For a company choose the audience *Internal*: *External* starts in testing: only the test users you list can connect, and their sign-ins end after 7 days. Publishing needs a public home page and privacy policy on the Branding page. Without Google's review people then see a warning, up to 100 of them.
  - Type **Desktop app**: works everywhere. On `http://localhost` the browser comes back by itself; from another address you paste the address the browser ended on.
  - Type **Web application**: comes back by itself at Pi's address, which has to be registered, such as `https://<your Pi>/x/pi.auth/callback`. Google takes public domains and loopback only (`http://127.0.0.1:8799/x/pi.auth/callback`), not names such as `pi.local`. Addresses can be added later without connecting accounts again.
  - Tick **Use this client for an AI-powered agent**. Google's servers refuse agents without it.

### Take over CatHerder's app registration

The registration is the Google Cloud project: its name on Google's page, scopes, review and users. Pi uses it whole. What may have to be new is the client inside it: Google [announced](https://developers.google.com/workspace/drive/release-notes) that clients without the mark for agents on 12 November 2026 stay without it, and its MCP servers refuse them.

1. In CatHerder's project, turn on the four APIs' MCP services.
2. Under Clients, open CatHerder's client.
   - **"Use this client for an AI-powered agent" is ticked:** in Pi choose *Enter a client you already have*. ID and secret are `Auth__Google__ClientId` and `Auth__Google__ClientSecret` in the service's environment file, `/etc/catherder/catherder_<name>.env` on CatHerder's host. They aren't in the workspace folder.
   - **It isn't, or can't be ticked:** create another client in the same project, type Web application, with the mark. Register `https://<Pi's public host>/x/pi.auth/callback` where Pi has or gets one, and `http://localhost:5274/signin-google`. Download its JSON file and choose it in Pi. CatHerder keeps running on its own client.
3. Connect each account once. Grants belong to a client, so CatHerder's can't be carried over to a new one.

With a localhost address you paste the address the browser ends on. Once Pi's own address is registered, download or enter the client again and the browser comes back by itself; connected accounts stay as long as it is the same client. *Organize Drive* asks for `drive`, which CatHerder never did: add that scope under Data Access first.

Never put a client's secret in this repository or a chat.

## Connect an account

1. In the place whose sessions should have it, + New → **Google account**. In Global, every session gets it; in a private project, only that project's. Who can read the account in Pi can read its files through Pi, so check the place's people first.
2. Tick what you and your agents may use, continue to Google, and agree there. What you untick at Google stays off.
3. **Organize Drive** is off at first. Without it, Drive lets Pi read everything and create files, but rename, move, share or trash only files Pi created. Editing the contents of documents, sheets and slides doesn't need it.

One thing is one Google account: add another for a second one. The gear shows the access, **Add access…** and **Disconnect**, which also takes the grant back at Google. Disconnect before you delete an account.

## Use

A connected account is named after its address, until you rename it. The tree has My Drive, Shared with me and Shared drives. A folder shows its files with owner, date and size: click a heading to sort, a name to open it. **New** makes a folder, document, spreadsheet, presentation or form in that folder, or in the open file's, and uploads files from your computer as they are.

A right click or ⋯ on a file offers Rename, Make a copy, Move, Move to trash, Download and Copy link. Select several with their boxes, or with Ctrl and Shift, and drag files onto a folder to move them. In the list, F2 renames and Delete moves to the trash. Without a client of the view's own (below), Google lets Pi change only files made in Pi until **Organize Drive** is ticked under Add access, which agents then have too; it asks before each file goes to the trash, and restoring is possible only at Google.

The address bar has the Google address of what is open; paste another one, or a file ID, to open that. While a file is open, a button under the message box puts its name and address into your message; agents take either.

The editor in the frame is Google's page, signed in as whoever this **browser** is signed in as at Google, not through Pi. If it asks for a sign-in, sign in to Google in the same browser and allow its cookies for Pi's page (Safari, Brave and strict modes block them). "Open in new tab" always works.

## Agents

Tools are in `catherder__google_drive__account`, once an account is connected on the session's path. They are Google's own, under Google's names and descriptions, read from its servers when Pi starts, so they stay current by themselves. A session whose role on the account is Viewer gets only those that read. On top:

| Tool | For |
| --- | --- |
| `outline_doc` | A document as one line per paragraph, with positions |
| `edit_doc` | Edits by words: replace, insert Markdown after a paragraph, remove. All in one change or none, refused if somebody else wrote meanwhile |
| `save_file`, `upload_file` | Between Drive and the machine the agent works on, up to 8 MB |

Google decides what a person has to confirm: sharing, trashing, changing files others see, and for company accounts reading files from outside. Its question appears in the chat and the Inbox with the choices it offers, and the call waits, also over a restart. "Always allow" is kept at Google for 90 days ([manage](https://studio.workspace.google.com/settings)). Changes to your own unshared files run without a question; a file's version history has the state before.

Not possible through Google's interface: creating a table of contents, page number fields, permanent deletion.

## Two clients: agents and the Drive view

The view uses the Drive API, as Google Drive's own page does, over an OAuth client of its own: no extra questions, Undo for the trash, files of any size, and all of a person's files whatever agents may do. Agents use Google's MCP servers over the client marked for agents. Google [asks for a separate client for each](https://support.google.com/cloud/answer/15549257), and its MCP servers take only the marked one.

The Google sign-in thing's Settings show how to make the view's client: a web application in the same Google Cloud project, without the mark for agents, with the two redirect addresses shown there. Connecting an account then covers both in one go; Google shows a page to confirm for each. Without that client the view goes through the MCP servers too, within their limits: uploads up to 8 MB, a question before each file goes to the trash, and no restoring.

From 1 February 2027 Google's [Workspace AI Tools Addendum](https://workspace.google.com/terms/ai-tools) requires AI agents to use its MCP servers or its command line tool instead of the REST APIs, except where a Workspace administrator certifies internal use. The free tier has 5,000 requests a day per project and product.

## Privacy

Refresh tokens and the client's secret are in Pi's vault; access tokens stay in memory. Neither reaches a page, a session or a log. File contents aren't stored, except where an agent's answer or a saved file keeps them. Agents with a shell on the machine Pi runs on can reach Pi's own data; that is Pi's limit, not one this plugin can close.

## Work on it

Node as Pi Roam needs it (26.15.1). `npm ci --ignore-scripts`, `npm run check`, `npm test`, and `npm run test:page` (Chrome or Chromium; `PI_ROAM_SHOTS=<folder>` photographs each step). The tests use a stand-in for Google and need no account. `services.ts` has the services and access levels, `rest.ts` the Drive API, `files.ts` what the view does over either, `mcp.ts` Google's protocol with its [questions](https://developers.google.com/workspace/guides/mcp-elicitation), `docs.ts` the editing by words. Another Google service with an MCP server, such as Calendar, is one entry in `SERVICES`, one in `ACCESS` and its text.
