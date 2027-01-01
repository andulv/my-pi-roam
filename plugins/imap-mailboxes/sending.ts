// A password or bearer token must never go to an arbitrary host from a form.
// Keep credential destinations bound to the configured provider on the server.
type Provider = { host: string; user: string; microsoft?: boolean; gmail?: string };
export function smtpHosts({ host, user, microsoft, gmail }: Provider) {
	const imap = host.toLowerCase().replace(/\.+$/, "");
	if (microsoft) {
		const servers = ["smtp-mail.outlook.com", "smtp.office365.com"];
		return /@(?:outlook|hotmail|live|msn)\./i.test(user) ? servers : servers.reverse();
	}
	if (gmail || imap === "imap.gmail.com") return ["smtp.gmail.com"];
	if (/^imap\.domeneshop\.(no|com)$/.test(imap)) return ["smtp.domeneshop.no"];
	if (imap.startsWith("imap.") && imap.split(".").length >= 3) return [imap.replace(/^imap\./, "smtp."), imap];
	return [imap];
}
export const providerFiles = ({ host, microsoft, gmail }: Provider) =>
	!!microsoft || !!gmail || /^imap\.gmail\.com\.*$/i.test(host);
