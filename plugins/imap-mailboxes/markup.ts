import { readerStyle } from "./reader-style.ts";

// Many newsletters are built entirely from layout tables. Give only tabular
// data a grid, and let wide sheets scroll independently of the surrounding text.
function formatTable(table: HTMLTableElement) {
	if (table.querySelector("table")) return;
	// A single labelled value (e.g. <th>Qty</th><td>12</td>) is data too.
	if (table.rows.length < 2 && !(table.querySelector("th") && table.querySelector("td"))) return;
	const rows = Array.from(table.rows);
	if (!rows.some((row) => row.cells.length >= 2)) return;
	// Keep dates and short labels together while letting longer descriptions wrap.
	const lengths: number[] = [];
	for (const row of rows) {
		Array.from(row.cells).forEach((cell, i) => {
			const text = cell.textContent.trim();
			lengths[i] = Math.max(lengths[i] ?? 0, text.length);
			if (/^[+-]?\d[\d., ]*%?$/.test(text)) cell.classList.add("number");
		});
	}
	for (const row of rows) {
		Array.from(row.cells).forEach((cell, i) => {
			if (lengths[i] <= 22) cell.classList.add("short");
			else if (lengths[i] > 40) cell.classList.add("prose");
		});
	}
	const wrap = document.createElement("div");
	wrap.className = "sheet";
	table.replaceWith(wrap);
	wrap.append(table);
}

// Tiptap imports every cell as an editable block, even empty spacers. Only
// keep the tables the reader identified as data. Unwrap the others in reading
// order *after* classification, so removing a nested table can't turn its
// parent into a spreadsheet. Keep separate cells from running together.
function unwrapLayoutTables(body: HTMLElement) {
	for (const table of Array.from(body.querySelectorAll("table")).reverse()) {
		if (table.parentElement?.classList.contains("sheet")) continue;
		// A single label/value row often nests a one-cell table in the
		// right column. Keep both on one line when each is just a paragraph.
		if (table.rows.length === 1 && table.rows[0].cells.length === 2 && !table.querySelector("caption")) {
			const [left, right] = Array.from(table.rows[0].cells, onlyParagraph);
			if (left && right) {
				left.append(left.textContent.trimEnd().endsWith(":") ? " " : " — ", ...Array.from(right.childNodes));
				table.replaceWith(left);
				continue;
			}
		}
		const content = document.createDocumentFragment();
		for (const cell of table.querySelectorAll("caption, th, td")) {
			if (cell.closest("table") !== table) continue;
			if (!cell.textContent.trim() && !cell.querySelector("hr")) continue;
			const block = document.createElement("div");
			// Layout engines frequently wrap the entire newsletter in a th.
			while (cell.firstChild) block.append(cell.firstChild);
			content.append(block);
		}
		table.replaceWith(content);
	}
}

function onlyParagraph(cell: HTMLElement) {
	let node = cell;
	while (
		node.firstElementChild &&
		node.childElementCount === 1 &&
		node.textContent.trim() === node.firstElementChild.textContent.trim() &&
		node.firstElementChild.matches("div,p")
	)
		node = node.firstElementChild as HTMLElement;
	return node.localName === "p" && node.textContent.trim() && !node.querySelector("br") ? node : undefined;
}

export function allowedLink(href: string) {
	return /^(https?:\/\/|mailto:)\S+$/i.test(href) || /^tel:\+?[0-9(). -]+$/i.test(href);
}

// Parse in an inert template. Do not transfer sender styles or live elements.
// For editable quotes retain safe links and translate common inline font
// styles (notably Outlook's spans) to ordinary semantic formatting.
export function cleanBody(html: string, mode: "read" | "quote" | "paste" = "read") {
	const template = document.createElement("template");
	template.innerHTML = html;
	const allowed = new Set(
		"p div span b strong i em u s br hr pre code h1 h2 h3 h4 h5 h6 blockquote ul ol li table thead tbody tfoot caption tr td th".split(
			" ",
		),
	);
	const clean = (node: Node, parent: HTMLElement, depth = 0) => {
		if (depth > 128) {
			parent.append(node.textContent ?? "");
			return;
		}
		for (const child of node.childNodes) {
			if (child.nodeType === 3) {
				const text = child.textContent ?? "";
				// Invisible preview padding (but not ordinary indentation or preformatted text).
				if (/[\u200b-\u200f\u00ad\ufeff]/.test(text) && !text.replace(/[\s\u200b-\u200f\u00ad\ufeff]/g, ""))
					continue;
				parent.append(text);
				continue;
			}
			if (!(child.nodeType === 1)) continue;
			const tag = (child as Element).localName;
			if (
				["style", "script", "head", "title", "svg", "noscript", "iframe", "object", "xml", "template"].includes(tag)
			)
				continue;
			const element = child as HTMLElement;
			const style = element.style;
			// Don't turn hidden inbox previews into visible quoted paragraphs.
			if (element.hidden || style?.display === "none" || style?.visibility === "hidden") continue;
			if (mode !== "read" && tag === "img") {
				const alt = element.getAttribute("alt")?.trim();
				if (alt && element.getAttribute("width") !== "1" && element.getAttribute("height") !== "1")
					parent.append(alt);
				continue;
			}
			const next = allowed.has(tag) ? document.createElement(tag) : parent;
			if (next !== parent) parent.append(next);
			let target = next;
			if (mode !== "read") {
				const href = element.getAttribute("href")?.trim();
				if (tag === "a" && href && allowedLink(href)) {
					const link = document.createElement("a");
					link.setAttribute("href", href);
					target.append(link);
					target = link;
				}
				if (style && element.hasAttribute("style") && /^(span|a|font|p|b|strong|i|em|u)$/.test(tag)) {
					const wrap = (name: string) => {
						const el = document.createElement(name);
						target.append(el);
						target = el;
					};
					if (style.fontWeight === "bold" || Number(style.fontWeight) >= 600) wrap("strong");
					if (style.fontStyle === "italic") wrap("em");
					if (style.textDecorationLine.includes("underline")) wrap("u");
				}
			}
			clean(child, target, depth + 1);
			if (tag === "table" && !["presentation", "none"].includes((child as Element).getAttribute("role") ?? ""))
				formatTable(next as HTMLTableElement);
			if (tag === "p") {
				// Editors insert standalone break paragraphs between sections. Use paragraph spacing instead.
				if (!next.textContent.trim() && !next.querySelector("table,hr")) next.remove();
				else if (next.childNodes.length === 1 && next.firstElementChild?.matches("b,strong"))
					next.className = "section";
			}
		}
	};
	const body = document.createElement("div");
	clean(template.content, body);
	if (mode !== "read") unwrapLayoutTables(body);
	return body;
}
export function safeMarkup(html: string) {
	const body = cleanBody(html);
	return `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'"><style>${readerStyle}</style><body>${body.innerHTML}</body>`;
}
