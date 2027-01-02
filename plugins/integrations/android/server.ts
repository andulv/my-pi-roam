import {
	type Ctx,
	callerKeyOf,
	contribute,
	defineFacet,
	invalid,
	nul,
	obj,
	type PiRoamPrincipal,
	str,
	union,
} from "@earendil-works/pi-roam/v1";
import { Http, thingServer } from "@earendil-works/pi-roam/v1/server";
import { Secrets, withSecret } from "@earendil-works/pi-roam/v1/server/secrets";
import { cards, smsContacts } from "./book.ts";
import { fingerprint, type Login, webUrl } from "./connection.ts";
import { Device, framePath, messages } from "./contract.ts";
import { download, entries, media, storage } from "./files.ts";
import { albums, photos, preview } from "./photos.ts";
import { clipboard, clipboardHistory, counts, dialer, type Phone, PhoneError, phone, probe } from "./plainapp.ts";
import { android } from "./plugin.ts";
import { conversations, recentTexts, sendSms, sims, smsPage, texts } from "./sms.ts";
import { local, transport } from "./transport.ts";

const saved = android.thingValue(Device, "connection", {
	version: 1,
	schema: union([obj({ host: str(), pin: str(), handle: str() }), nul()]),
	empty: null,
});

export default defineFacet((host) => {
	// Keep the LAN frame permission off Pi's main page. This static shell has no
	// scripts, credentials or access to the saved device. The browser contacts the phone directly.
	contribute(host, android.id("web"), (self) =>
		self.contribute(Http, {
			csp: { "frame-src": ["'self'"] },
			routes: {
				[`GET ${framePath}/:host`]: {
					public: true,
					handler: async ({ params, headers, framer, nonce }) => {
						const url = webUrl(params.host ?? "");
						if (
							!url ||
							headers.get("sec-fetch-dest") !== "iframe" ||
							headers.get("sec-fetch-site") !== "same-origin"
						)
							return { kind: "error", status: 403 };
						return {
							kind: "html",
							headers: {
								"Content-Security-Policy": `default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'${framer ? ` ${framer}` : ""}; style-src 'nonce-${nonce}'; frame-src ${url}`,
								"X-Frame-Options": "SAMEORIGIN",
							},
							body: `<!doctype html><title>Android</title>
<style nonce="${nonce}">iframe { position: fixed; inset: 0; width: 100%; height: 100%; border: 0 }</style>
<iframe title="PlainApp" referrerpolicy="no-referrer" sandbox="allow-scripts allow-forms allow-same-origin allow-downloads allow-modals"
 allow="fullscreen; clipboard-write; local-network-access; local-network" src="${url}"></iframe>`,
						};
					},
				},
			},
		}),
	);
	// A slow read must not block navigation. Writes (including credential changes) stay exclusive.
	let lastWrite = Promise.resolve();
	let allDone = lastWrite;
	function run<T>(fn: () => Promise<T>, mode: "read" | "write" = "write") {
		const ready = mode === "read" ? lastWrite : allDone;
		const result = ready.then(fn).catch((error) => {
			if (error instanceof PhoneError)
				throw invalid("args", `android: ${error.key}`, { message: messages.message(error.key) });
			throw error;
		});
		const done = result.then(
			() => undefined,
			() => undefined,
		);
		if (mode === "read") allDone = Promise.all([allDone, done]).then(() => undefined);
		else lastWrite = allDone = done;
		return result;
	}
	thingServer(host, Device, {
		values: [saved],
		implement: ({ thing, self, workspace, caller }) => {
			const connection = saved.at(self, thing);
			const vault = self.get(Secrets, {});
			const routes = transport(self, { workspace, callerKey: callerKeyOf(caller) });
			function connected<T>(
				ctx: Ctx<PiRoamPrincipal>,
				fn: (p: Phone) => Promise<T>,
				mode: "read" | "write" = "read",
				changeTo?: string,
			) {
				return run(async () => {
					const c = connection.value.value;
					if (!c) throw new PhoneError("missing");
					const target = await routes.target(changeTo ?? c.host, ctx);
					const result = await withSecret(
						vault,
						{ thing, token: c.handle },
						(bytes) => fn(phone(target, c.pin, JSON.parse(new TextDecoder().decode(bytes)) as Login)),
						ctx,
					);
					if (changeTo)
						await connection.update(
							(prev) => (prev?.handle === c.handle ? { ...prev, host: changeTo } : prev),
							ctx,
						);
					return result;
				}, mode);
			}
			return {
				tunnels: (_args, ctx) => routes.list(ctx),
				browser: () =>
					run(async () => {
						const { host, port } = await local(connection.value.value?.host ?? "");
						return `${host}:${port}`;
					}, "read"),
				connection: () => self.derive([connection.value], ([c]) => (c ? { host: c.host, pin: c.pin } : null)),
				save: ({ host, pin, clientId, token }, ctx) =>
					run(async () => {
						const login = { clientId, token };
						const status = await probe(phone(await routes.target(host, ctx), pin, login));
						const value = new TextEncoder().encode(JSON.stringify(login));
						try {
							const handle = await vault.put({ thing, value }, ctx);
							await connection.update(() => ({ host, pin: fingerprint(pin), handle }), ctx);
							await vault.keepOnly({ thing, tokens: [handle] }, ctx);
						} finally {
							value.fill(0);
						}
						return status;
					}),
				check: (_args, ctx) => connected(ctx, probe),
				counts: (_args, ctx) => connected(ctx, counts),
				volumes: (_args, ctx) => connected(ctx, (p) => storage(p)),
				files: (args, ctx) => connected(ctx, (p) => entries(p, args)),
				download: (args, ctx) => connected(ctx, (p) => download(p, args.path)),
				photos: (args, ctx) => connected(ctx, (p) => photos(p, args.offset, args.filter)),
				preview: (args, ctx) => connected(ctx, (p) => preview(p, args.id)),
				smsContacts: (_args, ctx) => connected(ctx, smsContacts),
				threads: (args, ctx) => connected(ctx, (p) => conversations(p, args.offset, args.archived)),
				recentTexts: ({ ids, archived }, ctx) => connected(ctx, (p) => recentTexts(p, ids, archived)),
				smsPage: ({ box, offset }, ctx) => connected(ctx, (p) => smsPage(p, box, offset)),
				texts: (args, ctx) => connected(ctx, (p) => texts(p, args.id, args.offset, args.archived)),
				sims: (_args, ctx) => connected(ctx, (p) => sims(p)),
				sendSms: (args, ctx) => connected(ctx, (p) => sendSms(p, args), "write"),
				media: (args, ctx) => connected(ctx, (p) => media(p, args.kind, args.offset)),
				cards: (args, ctx) => connected(ctx, (p) => cards(p, args)),
				clipboardHistory: ({ offset }, ctx) => connected(ctx, (p) => clipboardHistory(p, offset)),
				clipboard: (args, ctx) => connected(ctx, (p) => clipboard(p, args.text), "write"),
				dialer: (args, ctx) => connected(ctx, (p) => dialer(p, args.number), "write"),
				albums: (_args, ctx) => connected(ctx, albums),
				switchConnection: ({ host }, ctx) => connected(ctx, probe, "write", host),
				disconnect: (ctx) =>
					run(async () => {
						await connection.update(() => null, ctx);
						await vault.keepOnly({ thing, tokens: [] }, ctx);
						return null;
					}),
			};
		},
	});
});
