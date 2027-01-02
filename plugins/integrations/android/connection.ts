// Normalize bare LAN addresses and HTTPS origins only. DNS names still need a private IP check on Pi.
export function privateIp(host: string) {
	const parts = host.split(".");
	if (parts.length !== 4 || parts.some((p) => !/^(0|[1-9]\d{0,2})$/.test(p) || +p > 255)) return false;
	const [a, b] = parts.map(Number);
	return a === 10 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31);
}
export type Endpoint = { host: string; port: number };
export function lan(address: string): Endpoint | undefined {
	const match = /^(https:\/\/)?([a-z0-9.-]{1,253})(?::([0-9]{1,5}))?\/?$/i.exec(address.trim());
	if (!match) return;
	const host = match[2].toLowerCase();
	const port = Number(match[3] ?? (match[1] ? 443 : 8443));
	if (port < 1 || port > 65535 || host === "localhost" || host.endsWith(".localhost")) return;
	if (!privateIp(host)) {
		if (/(?:^|\.)(?:[0-9]+|0x[0-9a-f]+)$/.test(host)) return;
		if (!host.split(".").every((part) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(part))) return;
	}
	return { host, port };
}
export const origin = ({ host, port }: Endpoint) => `https://${host}:${port}/`;
// The frame shell never looks up a name or embeds a tunnel, public host or user-supplied URL.
export function webUrl(authority: string) {
	const target = lan(authority);
	return target && privateIp(target.host) ? origin(target) : undefined;
}
export function fingerprint(value: string) {
	const clean = value.trim().replaceAll(":", "").toUpperCase();
	return /^[0-9A-F]{64}$/.test(clean) ? clean : "";
}
export interface Login {
	clientId: string;
	token: string;
}
export function valid({ clientId, token }: Login) {
	return /^[A-Za-z0-9._-]{1,128}$/.test(clientId) && /^[A-Za-z0-9_+./~=-]{16,2048}$/.test(token);
}
export function credentials(id: string, secret: string): Login | undefined {
	const login = { clientId: id.trim(), token: secret.trim() };
	if (!login.clientId) {
		const clients = Array.from(secret.matchAll(/["']c-id:\s*([^"'\s]+)["']/gi));
		const tokens = Array.from(secret.matchAll(/["']Authorization:\s*Bearer\s+([^"'\s]+)["']/gi));
		if (clients.length !== 1 || tokens.length !== 1) return;
		login.clientId = clients[0][1];
		login.token = tokens[0][1];
	}
	return valid(login) ? login : undefined;
}
export function phoneNumber(input: string) {
	const number = input.trim().replace(/[ ()-]/g, "");
	return /^\+?\d{3,20}$/.test(number) ? number : "";
}
