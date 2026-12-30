import { readerStyle } from "./reader-style.ts";

// Many newsletters are built entirely from layout tables. Give only tabular
// data a grid, and let wide sheets scroll independently of the surrounding text.
function formatTable(table: HTMLTableElement) {
	if (table.querySelector("table") || table.rows.length < 2) return;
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

// Parse in an inert template; copy only plain formatting, never attributes or live sender HTML.
export function safeMarkup(html: string) {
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
				parent.append(child.textContent ?? "");
				continue;
			}
			if (!(child.nodeType === 1)) continue;
			const tag = (child as Element).localName;
			if (["style", "script", "head", "svg", "noscript", "iframe", "object"].includes(tag)) continue;
			const next = allowed.has(tag) ? document.createElement(tag) : parent;
			if (next !== parent) parent.append(next);
			clean(child, next, depth + 1);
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
	return `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'"><style>${readerStyle}</style><body>${body.innerHTML}</body>`;
}
