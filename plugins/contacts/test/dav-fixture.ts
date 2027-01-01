import assert from "node:assert/strict";
import type { TestContext } from "node:test";

const main = "/books/people/";
const props = (url: string, xml: string) =>
	`<d:response><d:href>${url}</d:href><d:propstat><d:prop>${xml}</d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>`;
const type = "<d:resourcetype><d:collection/><c:addressbook/></d:resourcetype>";
function multi(body: string) {
	return new Response(
		`<d:multistatus xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:carddav">${body}</d:multistatus>`,
		{ status: 207, headers: { "Content-Type": "application/xml" } },
	);
}
export const login = { user: "fixture-login", password: "fixture-mail-password" };
export function fixture(t: TestContext) {
	const real = globalThis.fetch;
	t.after(() => {
		globalThis.fetch = real;
	});
	const config = {
		password: login.password,
		origin: "https://carddav.domeneshop.no",
		base: "/",
		shard: "",
		redirects: new Map<string, string>(),
		home: "/books/",
		principal: "/principals/lab/",
		sync: true,
		readonly: false,
		partial: false,
		invalid: false,
		failWrite: false,
		empty: false,
		single: false,
	};
	const calls: string[] = [];
	let version = 0;
	const cards = new Map<string, { version: number; data: string }>();
	const deleted = new Map<string, number>();
	function set(key: string, data: string) {
		cards.set(key, { version: ++version, data });
		deleted.delete(key);
	}
	function remove(key: string) {
		cards.delete(key);
		deleted.set(key, ++version);
	}
	function seed(id: string, name: string) {
		set(
			`${main}${id}.vcf`,
			`BEGIN:VCARD\r\nVERSION:3.0\r\nUID:${id}\r\nFN:${name}\r\nN:;${name};;;\r\nX-EXTRA:keep-me\r\nEND:VCARD\r\n`,
		);
	}
	seed("one", "Astrid");
	seed("two", "Bjørn");
	const response = (status: number) => new Response(null, { status });
	globalThis.fetch = async (input, init) => {
		const url = new URL(input instanceof Request ? input.url : input);
		if (url.hostname === "localhost" || url.hostname === "127.0.0.1") return real(input, init);
		assert.ok(url.origin === config.origin || url.origin === config.shard);
		assert.ok("dispatcher" in (init ?? {}));
		assert.ok(init?.redirect === "error" || (init?.method === "PROPFIND" && init.redirect === "manual"));
		const { pathname: path } = url;
		const method = init?.method;
		const headers = new Headers(init?.headers);
		const body = String(init?.body ?? "");
		calls.push(`${method} ${path}`);
		if (
			headers.get("Authorization") !== `Basic ${Buffer.from(`${login.user}:${config.password}`).toString("base64")}`
		)
			return new Response("private details fixture-secret", { status: 401 });
		const items = (keys: string[], content = false) =>
			keys
				.map((key) => {
					const entry = cards.get(key)!;
					return props(
						key,
						`<d:getetag>"${entry.version}"</d:getetag>${content ? `<c:address-data><![CDATA[${entry.data}]]></c:address-data>` : ""}`,
					);
				})
				.join("");
		if (method === "PROPFIND") {
			const location = config.redirects.get(path);
			if (location) return new Response(null, { status: 301, headers: { Location: location } });
			if (path === "/" && config.base !== "/") return response(405);
			if (path === config.base)
				return multi(
					props(path, `<d:current-user-principal><d:href>${config.principal}</d:href></d:current-user-principal>`),
				);
			if (path === new URL(config.principal, config.origin).pathname)
				return multi(
					props(path, `<c:addressbook-home-set><d:href>${config.home}</d:href></c:addressbook-home-set>`),
				);
			if (path === "/books/") {
				const book = (key: string, name: string, readonly: boolean) =>
					props(
						key,
						`${type}<d:displayname>${name}</d:displayname><d:current-user-privilege-set><d:privilege><d:${readonly ? "read" : "write"}/></d:privilege></d:current-user-privilege-set>${config.sync ? `<d:sync-token>urn:${version}</d:sync-token>` : ""}`,
					);
				return multi(
					props(path, "<d:resourcetype><d:collection/></d:resourcetype>") +
						book(main, "Personal", config.readonly) +
						(config.single ? "" : book("/books/team/", "Team", true)),
				);
			}
			if (path === main) return multi(props(path, type) + (config.empty ? "" : items([...cards.keys()])));
			if (path === "/books/team/") return multi(props(path, type));
		}
		if (method === "REPORT" && path === main) {
			if (body.includes("sync-collection")) {
				if (config.invalid)
					return new Response('<d:error xmlns:d="DAV:"><d:valid-sync-token/></d:error>', { status: 403 });
				const since = Number(/<d:sync-token>urn:(\d+)</.exec(body)?.[1]);
				assert.ok(Number.isFinite(since));
				const del = [...deleted]
					.filter(([, n]) => n > since)
					.map(
						([key]) =>
							`<d:response><d:href>${key}</d:href><d:status>HTTP/1.1 404 Not Found</d:status></d:response>`,
					)
					.join("");
				return multi(
					items([...cards.keys()].filter((k) => cards.get(k)!.version > since)) +
						del +
						`<d:sync-token>urn:${version}</d:sync-token>`,
				);
			}
			const keys = [...body.matchAll(/<d:href>([^<]+)<\/d:href>/g)].map((m) => m[1]!);
			assert.ok(keys.length > 0 && keys.length <= 50);
			if (config.partial) keys.pop();
			return multi(items(keys, true));
		}
		assert.ok(path.startsWith(main));
		const item = cards.get(path);
		if (method === "GET")
			return item ? new Response(item.data, { headers: { ETag: `"${item.version}"` } }) : response(404);
		if (item) assert.equal(headers.get("if-match"), `"${item.version}"`);
		else assert.equal(headers.get("if-none-match"), "*");
		if (config.failWrite) return response(412);
		if (method === "PUT") {
			set(path, body);
			return response(item ? 204 : 201);
		}
		if (method === "DELETE" && item) {
			remove(path);
			return response(204);
		}
		throw new Error("Unexpected request");
	};
	return { calls, config, seed, cards, remove, set };
}
