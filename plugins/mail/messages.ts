import { mailPlugin } from "./plugin.ts";
export const messages = mailPlugin.messages({
	en: { title: "Mailbox", view: "Mail", read: "Read mail", manage: "Manage account" },
	de: { title: "Postfach", view: "Mail", read: "E-Mails lesen", manage: "Konto verwalten" },
});
