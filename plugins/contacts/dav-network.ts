import { lookup } from "node:dns";
import type { LookupFunction } from "node:net";
import ipaddr from "ipaddr.js";
import Agent from "undici/lib/dispatcher/agent.js";
import type { DavTarget } from "./contract.ts";
import { BookError } from "./model.ts";

// A public DNS name only. Literal IPs bypass the socket's lookup callback.
export function publicEndpoint(url: URL) {
	return (
		url.protocol === "https:" &&
		!url.username &&
		!url.password &&
		!url.pathname.includes("//") &&
		/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,62}$/i.test(url.hostname) &&
		!/\.(?:local|localhost|internal|onion|lan|home\.arpa)$/i.test(url.hostname)
	);
}

export function targetFor({ server }: DavTarget): DavTarget {
	const url = URL.parse(server);
	if (
		!url ||
		!/^https:\/\/[^/]/i.test(server) ||
		/[\\?#\s]/.test(server) ||
		/\p{Cc}/u.test(server) ||
		server.split("/")[2]?.includes("@") ||
		!publicEndpoint(url)
	)
		throw new BookError("Enter a public HTTPS server name and path, without credentials, query or fragment.");
	if (url.href.length > 2048) throw new BookError("The CardDAV server address is too long.");
	return { server: url.href };
}

const globalV6 = ipaddr.IPv6.parse("2000::");
export function publicAddress(address: string) {
	const ip = ipaddr.parse(address);
	// Only globally routable unicast. Also exclude Azure's platform virtual IP.
	return (
		ip.range() === "unicast" && (ip.kind() === "ipv4" ? ip.toString() !== "168.63.129.16" : ip.match(globalV6, 3))
	);
}
// Filter inside the actual TLS socket lookup, not in a preflight that could be
// followed by a second (rebound) DNS answer. Keep hostname verification and SNI.
export const publicLookup: LookupFunction = (host, options, callback) => {
	lookup(host, { all: true, verbatim: true }, (error, addresses) => {
		if (error) return callback(error, []);
		const first = addresses[0];
		if (!first || !addresses.every((a) => publicAddress(a.address)))
			return callback(new Error("CardDAV requires public addresses"), []);
		if (options.all) callback(null, addresses);
		else callback(null, first.address, first.family);
	});
};
export const davAgent = new Agent({
	connect: { lookup: publicLookup, rejectUnauthorized: true },
	allowH2: false,
	connections: 4,
	maxOrigins: 128,
});
