// Shared validation. Never use the host, request body, or flags from a copied cURL example.
export function endpoint(host: string) {
	if (host === "chisel") return { host, port: 18443 };
	const parts = host.split(".");
	if (parts.length !== 4 || parts.some((p) => !/^(0|[1-9]\d{0,2})$/.test(p) || +p > 255)) return;
	const [a, b] = parts.map(Number);
	if (a === 10 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31)) return { host, port: 8443 };
}
// The Pi-local tunnel is never a browser destination.
export function webUrl(host: string) {
	const target = endpoint(host);
	return target && target.host !== "chisel" ? `https://${target.host}:${target.port}/` : undefined;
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
