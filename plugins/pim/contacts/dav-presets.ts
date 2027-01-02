// Presets fill the same editable server field. Neither discovery nor sync needs a provider name.
export const presets = {
	domeneshop: {
		name: "Domeneshop",
		server: "https://carddav.domeneshop.no/",
		hint: "Use your IMAP username and mailbox password.",
	},
	fastmail: {
		name: "Fastmail",
		server: "https://carddav.fastmail.com/dav/",
		hint: "Use your full username and an app password with Contacts access.",
	},
	icloud: {
		name: "iCloud",
		server: "https://contacts.icloud.com/",
		hint: "Use your Apple Account email and an app-specific password.",
	},
	nextcloud: {
		name: "Nextcloud",
		server: "",
		suffix: "/remote.php/dav",
		hint: "Enter your Nextcloud installation URL and use an app password. Pi adds /remote.php/dav/ if needed.",
	},
};
export type Preset = keyof typeof presets;
export function presetUrl(preset: Preset | "", server: string) {
	const entry = preset && presets[preset];
	if (!entry || !("suffix" in entry)) return server;
	const { suffix } = entry;
	const url = URL.parse(server);
	if (!url || url.protocol !== "https:") return server;
	const path = url.pathname.replace(/\/$/, "");
	url.pathname = path.endsWith(suffix) ? `${path}/` : `${path}${suffix}/`;
	return url.href;
}
