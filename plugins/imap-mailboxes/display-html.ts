import createDOMPurify from "dompurify";
import { allowedLink } from "./markup.ts";

// Only mount the result in the dedicated, scriptless message frame. In
// particular, the frame's own CSP, not a CSS regex, decides what CSS can load.
export function displayHtml(html: string, remote: boolean) {
	const cleaned = createDOMPurify(window).sanitize(html, {
		WHOLE_DOCUMENT: true,
		RETURN_DOM: true,
		USE_PROFILES: { html: true },
		ADD_TAGS: ["link"],
		ALLOW_DATA_ATTR: false,
		FORBID_TAGS: [
			"base",
			"meta",
			"form",
			"input",
			"textarea",
			"button",
			"select",
			"video",
			"audio",
			"source",
			"track",
			"iframe",
			"object",
			"embed",
			"template",
			"noscript",
			"title",
		],
		FORBID_ATTR: ["ping", "srcset", "autofocus", "contenteditable", "download", "target", "popover", "is"],
	});
	const root = cleaned ?? document.implementation.createHTMLDocument().documentElement;
	let external = false;
	for (const link of root.querySelectorAll("link")) {
		const sheet = link.rel.toLowerCase() === "stylesheet" && /^https:\/\//i.test(link.getAttribute("href") ?? "");
		if (sheet) external = true;
		if (!sheet || !remote) link.remove();
	}
	for (const link of root.querySelectorAll<HTMLAnchorElement>("a,area")) {
		if (!allowedLink(link.getAttribute("href") ?? "")) link.removeAttribute("href");
		else {
			link.target = "_blank";
			link.rel = "noopener noreferrer";
		}
	}
	for (const img of root.querySelectorAll("img")) {
		const src = img.getAttribute("src") ?? "";
		if (/^cid:/i.test(src)) {
			img.dataset.cid = src.slice(4);
			img.removeAttribute("src");
		} else if (/^https:\/\//i.test(src)) {
			external = true;
			if (!remote) img.removeAttribute("src");
		} else if (!/^data:image\/(?:png|gif|jpe?g|webp|avif);base64,/i.test(src)) img.removeAttribute("src");
	}
	if (!external)
		external = Array.from(root.querySelectorAll("style,[style],[background]")).some(
			(e) =>
				e.hasAttribute("background") ||
				/url\s*\(|@import/i.test(e.localName === "style" ? e.textContent : (e.getAttribute("style") ?? "")),
		);
	const base = root.ownerDocument.createElement("style");
	base.textContent = `html{background:white;color:#20242a;font:14px system-ui;overflow-wrap:anywhere}body{margin:10px}img,table{max-width:100%}pre{white-space:pre-wrap}`;
	root.querySelector("head")?.prepend(base);
	return { root, external };
}
