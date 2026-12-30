import { mailPlugin } from "./plugin.ts";
export const messages = mailPlugin.messages({
	en: {
		microsoft: "Microsoft Mail sign-in",
		signIn: "Sign in with Microsoft",
		clientRead: "View app registration",
		clientManage: "Manage app registration",
		attachment: "Attachment",
		title: "Mailbox",
		view: "Mail",
		read: "Read mail",
		manage: "Manage account",
	},
	de: {
		microsoft: "Microsoft Mail-Anmeldung",
		signIn: "Mit Microsoft anmelden",
		clientRead: "App-Registrierung ansehen",
		clientManage: "App-Registrierung verwalten",
		attachment: "Anhang",
		title: "Postfach",
		view: "Mail",
		read: "E-Mails lesen",
		manage: "Konto verwalten",
	},
});
