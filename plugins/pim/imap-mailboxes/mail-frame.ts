import { mailPlugin } from "./plugin.ts";

export const framePath = mailPlugin.route("message");
// Only a static, empty document travels over HTTP. The parent can set the
// sanitized body and read a selection, but the frame cannot run any scripts.
export const sandbox = "allow-same-origin allow-popups allow-popups-to-escape-sandbox";
export function emptyFrame(remote: boolean, framer?: string) {
	const https = remote ? " https:" : "";
	return {
		kind: "html" as const,
		body: '<!doctype html><meta charset="utf-8"><body></body>',
		headers: {
			"Referrer-Policy": "no-referrer",
			"X-DNS-Prefetch-Control": "off",
			"Content-Security-Policy": `sandbox ${sandbox}; default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'${framer ? ` ${framer}` : ""}; style-src 'unsafe-inline'${https}; img-src data: blob:${https}; font-src data:${https}`,
		},
	};
}
