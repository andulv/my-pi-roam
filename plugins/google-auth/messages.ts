import { authPlugin } from "./plugin.ts";

export const messages = authPlugin.messages({
	en: {
		title: "Google app registration",
		read: "See the client ID and setup",
		use: "Use this registration to sign in",
		manage: "Manage the OAuth client",
		makeHint:
			"Name this client above, for example “Drive view” or “Drive agents”. People with access here can use it to sign in. Import Google’s JSON file in Settings after you make it.",
		empty: "An admin needs to import a Google OAuth client before anyone can use this registration.",
		web: "Web application",
		desktop: "Desktop app",
		marked: "Marked for AI agents",
		markHint:
			"Match “Use this client for an AI-powered agent” in Google Cloud. Leave it off for the Drive view. The file doesn’t include this setting. You can’t change it after import.",
		yes: "Yes",
		no: "No",
		import: "Import JSON…",
		replace: "Replace JSON…",
		importing: "Importing…",
		importHint: "Choose the OAuth client JSON downloaded from Google Cloud. Pi stores the secret in Pi Secrets.",
		replaceHint:
			"Use the same client ID and type to update the secret or redirects. Connected accounts stay signed in. Anyone signing in during the change must start again.",
		saved: "Client saved. Choose this registration when you connect an account.",
		tooLarge: "Choose a Google OAuth client JSON file of 32 KB or less.",
		unreadable: "Couldn’t read the file. Download the client JSON again and retry.",
		setup: "Google Cloud setup",
		personal: "Personal setup",
		personalHint: (link: string) => `Just you? ${link} creates a marked Desktop app for your Google account alone.`,
		create: "create an OAuth client",
		enable: "Enable the Drive API",
		enableAgents: "Enable the Drive, Docs, Sheets and Slides APIs and their MCP services",
		project: (enable: string, create: string) =>
			`${enable} in your Google Cloud project, set up the consent screen and ${create}. Use separate client IDs for the Drive view and agents.`,
		testing: "For an External app in Testing, add test users. They’ll need to sign in again after seven days.",
		loopback:
			"Desktop app works only when you open Pi at http://localhost or http://127.0.0.1 with Pi’s port. No redirect URI setup needed.",
		addresses: "Authorized redirect URIs",
		edit: "Edit redirect URIs…",
		list: "Pi redirect URIs, one per line",
		listHint:
			"Add these exact addresses in Google Cloud first. This changes only Pi’s list, not the client secret or connected accounts. Unfinished sign-ins must restart.",
		cancel: "Cancel",
		save: "Save redirects",
		updated: "Redirect URIs saved.",
		webSingle: "For a Web application, add this exact address under Authorized redirect URIs.",
		webPair:
			"For a Web application, add both addresses under Authorized redirect URIs. The second lets you connect the Drive view and agents in one go.",
		missing: "This Pi’s sign-in address is missing. Add it in Google Cloud and in this registration.",
		missingNext:
			"To connect the Drive view and agents in one go, add the second address in Google Cloud and in this registration.",
		copy: "Copy",
		copyAddress: (address: string) => `Copy ${address}`,
		copied: "Copied",
		copyFailed: "Couldn’t copy. Select the address and copy it manually.",
	},
});
