import { mailPlugin } from "./plugin.ts";
export const messages = mailPlugin.messages({
	en: {
		microsoft: "Microsoft Mail sign-in",
		signIn: "Sign in with Microsoft",
		clientRead: "View app registration",
		clientManage: "Manage app registration",
		attachment: "Attachment",
		message: "Message",
		title: "Mailbox",
		view: "Mail",
		read: "Read mail",
		organize: "Organize mail",
		manage: "Manage account",
	},
	de: {
		microsoft: "Microsoft Mail-Anmeldung",
		signIn: "Mit Microsoft anmelden",
		clientRead: "App-Registrierung ansehen",
		clientManage: "App-Registrierung verwalten",
		attachment: "Anhang",
		message: "Nachricht",
		title: "Postfach",
		view: "Mail",
		read: "E-Mails lesen",
		organize: "E-Mails organisieren",
		manage: "Konto verwalten",
	},
});
