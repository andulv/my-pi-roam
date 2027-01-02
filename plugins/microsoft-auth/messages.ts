import { authPlugin } from "./plugin.ts";
export const messages = authPlugin.messages({
	en: {
		title: "Microsoft app registration",
		read: "See the client ID and setup",
		use: "Use this registration to sign in",
		manage: "Manage the OAuth client",
		signIn: "Verify with Microsoft",
		makeHint:
			"Name this client above, for example “Work Outlook”. People with access here can use it to sign in. Enter the Microsoft Entra application ID and client secret in Settings after you make it.",
		empty: "An admin needs to verify a Microsoft Entra Web application before anyone can use this registration.",
		setup: "Microsoft Entra setup",
		redirect:
			"Register a Web application for work, school and personal Microsoft accounts. Add this exact redirect URI for each Pi address you use.",
		permissions:
			"Use delegated permissions: openid, profile, email and offline_access. Add only what you need: Exchange IMAP.AccessAsUser.All for mail, SMTP.Send for sending, Graph Calendars.ReadWrite for Calendar or Contacts.ReadWrite for Contacts.",
		application: "Application (client) ID",
		invalidId: "Enter the application ID from Entra → Overview.",
		secret: "Client secret Value",
		secretHint:
			"Paste the Value from Certificates & secrets, not the Secret ID. Pi saves it in Pi Secrets after verification.",
		verifyHint:
			"Keep this page open. Verification checks the app and redirect, not access to mail, calendars or contacts.",
		rotateHint:
			"Replace the secret for this client without reconnecting accounts. Unfinished sign-ins must restart. Make a new registration for a different client ID.",
		save: "Verify and save with Microsoft",
		saved: "Client verified and saved. Choose this registration when you connect an account.",
		copy: "Copy",
		copyAddress: (address: string) => `Copy ${address}`,
		copied: "Copied",
		copyFailed: "Couldn’t copy. Select the address and copy it manually.",
	},
});
