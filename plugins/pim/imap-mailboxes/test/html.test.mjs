import assert from "node:assert/strict";
import { it } from "node:test";
import { JSDOM } from "jsdom";
import { displayHtml } from "../display-html.ts";
import { emptyFrame } from "../mail-frame.ts";

it("showing remote images never enables scripts, forms or redirects in received mail", (t) => {
	const { window } = new JSDOM();
	globalThis.window = window;
	t.after(() => {
		delete globalThis.window;
		window.close();
	});
	const html = `<meta http-equiv="refresh" content="0;url=https://example.org/">
 <form><input></form><script>bad()</script><iframe></iframe>
 <link rel="stylesheet" href="https://example.org/style.css">
 <img src="https://example.org/pixel" srcset="https://example.org/big 2x" onerror="bad()">
 <img src="cid:logo"><a href="javascript:bad()">bad</a><a href="https://example.org">ok</a>`;
	for (const remote of [false, true]) {
		const { root, external } = displayHtml(html, remote);
		assert.ok(external);
		assert.equal(root.querySelectorAll("img[src],link").length, remote ? 2 : 0);
		assert.ok(root.querySelector('img[data-cid="logo"]'));
		assert.equal(root.querySelectorAll("a[href]").length, 1);
		assert.ok(!root.querySelector("iframe,form,meta,input,script,[srcset],[onerror]"));
		const policy = emptyFrame(remote).headers["Content-Security-Policy"];
		assert.match(policy, /default-src 'none'/);
		assert.match(policy, /sandbox /);
		assert.equal(policy.includes("https:"), remote);
		assert.doesNotMatch(policy, /allow-scripts|allow-forms/);
	}
});
