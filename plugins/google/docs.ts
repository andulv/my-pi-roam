// Editing a Google Doc by its words. Google's own edits take positions that shift with every change; here an edit names
// the text it is about, all of them are worked out against one reading, and they go out as one change or not at all.
import { isRecord, type Json, records, text } from "./json.ts";

type Paragraph = {
	readonly tab: string;
	readonly start: number;
	/** After its line break. */
	readonly end: number;
	readonly style: string;
	readonly bullet: boolean;
	/** One character per position, so that an offset in it is an offset in the document. */
	readonly text: string;
	/** Where it stands in a table: `2,1` is row 2, column 1, from 0. */
	readonly cell: string;
};

/** Where a picture, a chip or a footnote mark stands. */
const OBJECT = "\uFFFC";

function paragraphsIn(content: unknown, tab: string, cell: string, found: Paragraph[]): void {
	for (const block of records(content)) {
		if (isRecord(block.table))
			records(block.table.tableRows).forEach((row, y) => {
				records(row.tableCells).forEach((one, x) => {
					paragraphsIn(one.content, tab, `${cell ? `${cell} > ` : ""}${y},${x}`, found);
				});
			});
		if (!isRecord(block.paragraph)) continue;
		const { bullet, elements, paragraphStyle } = block.paragraph;
		found.push({
			tab,
			start: Number(block.startIndex ?? 0),
			end: Number(block.endIndex),
			style: isRecord(paragraphStyle) ? text(paragraphStyle.namedStyleType) : "",
			bullet: isRecord(bullet),
			text: records(elements)
				.map(({ endIndex, startIndex, textRun }) =>
					isRecord(textRun) ? text(textRun.content) : OBJECT.repeat(Number(endIndex) - Number(startIndex ?? 0)),
				)
				.join(""),
			cell,
		});
	}
}

function tabsIn(tabs: unknown): { id: string; title: string; content: unknown }[] {
	return records(tabs).flatMap(({ childTabs, documentTab, tabProperties }) => {
		const about = isRecord(tabProperties) ? tabProperties : {};
		const body = isRecord(documentTab) && isRecord(documentTab.body) ? documentTab.body : {};
		return [{ id: text(about.tabId), title: text(about.title), content: body.content }, ...tabsIn(childTabs)];
	});
}

export type Doc = {
	readonly title: string;
	readonly revision: string;
	readonly tabs: { readonly id: string; readonly title: string; readonly paragraphs: Paragraph[] }[];
};

/** `read_doc`'s answer: the document as the Docs API gives it, with or without tabs. */
export function readDoc(answer: unknown): Doc {
	const doc = isRecord(answer) && isRecord(answer.content) ? answer.content : isRecord(answer) ? answer : {};
	const tabs = tabsIn(doc.tabs);
	const body = isRecord(doc.body) ? doc.body : {};
	return {
		title: text(doc.title),
		revision: text(doc.revisionId),
		tabs: (tabs.length > 0 ? tabs : [{ id: "", title: "", content: body.content }]).map(({ content, id, title }) => {
			const paragraphs: Paragraph[] = [];
			paragraphsIn(content, id, "", paragraphs);
			return { id, title, paragraphs };
		}),
	};
}

/** One line per paragraph: its positions, what it is, its text. */
export function outline({ tabs }: Doc): string {
	return tabs
		.flatMap(({ id, paragraphs, title }) => [
			...(id ? [`# tab ${id} ${JSON.stringify(title)}`] : []),
			...paragraphs.map(({ bullet, cell, end, start, style, text }) => {
				const what = [cell && `[${cell}]`, style === "NORMAL_TEXT" ? "" : style, bullet && "•"].filter(Boolean);
				return [`${start}-${end}`, ...what, text.replace(/\n$/, "").replaceAll("\v", "⏎")].join(" ");
			}),
		])
		.join("\n");
}

export type Edit =
	| { readonly find: string; readonly replace: string }
	| { readonly after: string; readonly markdown: string }
	| { readonly remove: string };

export class EditProblem extends Error {}

type Style = { readonly start: number; readonly end: number; readonly style: Json; readonly fields: string };
type Line = { text: string; named: string; list: "" | "bullet" | "number"; depth: number; styles: Style[] };

const INLINE = /\*\*(.+?)\*\*|__(.+?)__|\*(.+?)\*|_(.+?)_(?!\w)|`([^`]+)`|\[([^\]]+)\]\(([^)\s]+)\)/;
/** Reads bold, italic, code and links, also inside one another. */
function inline(source: string, line: Line, inherited: readonly Omit<Style, "start" | "end">[] = []): void {
	let rest = source;
	const put = (words: string) => {
		const start = line.text.length;
		line.text += words;
		for (const one of inherited) if (words) line.styles.push({ start, end: line.text.length, ...one });
	};
	for (;;) {
		const match = INLINE.exec(rest);
		if (!match) {
			put(rest);
			return;
		}
		put(rest.slice(0, match.index));
		const [whole, bold, bold2, italic, italic2, code, label, url] = match;
		const inner = bold ?? bold2 ?? italic ?? italic2 ?? code ?? label ?? "";
		const style = url
			? { style: { link: { url } }, fields: "link" }
			: code
				? { style: { weightedFontFamily: { fontFamily: "Roboto Mono" } }, fields: "weightedFontFamily" }
				: bold || bold2
					? { style: { bold: true }, fields: "bold" }
					: { style: { italic: true }, fields: "italic" };
		if (code) {
			const start = line.text.length;
			put(inner);
			line.styles.push({ start, end: line.text.length, ...style });
		} else inline(inner, line, [...inherited, style]);
		rest = rest.slice(match.index + whole.length);
	}
}

/** Headings, lists, paragraphs and inline styles. */
export function readMarkdown(source: string): Line[] {
	const lines: Line[] = [];
	let open: Line | undefined;
	for (const raw of source.replaceAll("\r\n", "\n").split("\n")) {
		if (/^\s*(\|.*\||```.*)\s*$/.test(raw))
			throw new EditProblem(
				"Tables and code blocks can't be inserted as Markdown. Use update_doc (insertTable), or create_file with contentMimeType text/markdown for a new document.",
			);
		if (raw.trim() === "") {
			open = undefined;
			continue;
		}
		const heading = /^(#{1,6})\s+(.*)$/.exec(raw);
		const item = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/.exec(raw);
		if (!heading && !item && open) {
			// A paragraph goes on in the next line.
			inline(` ${raw.trim()}`, open);
			continue;
		}
		const line: Line = {
			text: "",
			named: heading ? `HEADING_${heading[1]?.length}` : "NORMAL_TEXT",
			list: item ? (/\d/.test(item[2] ?? "") ? "number" : "bullet") : "",
			depth: item ? Math.floor((item[1] ?? "").replaceAll("\t", "  ").length / 2) : 0,
			styles: [],
		};
		inline(heading?.[2] ?? item?.[3] ?? raw.trim(), line);
		lines.push(line);
		open = heading ? undefined : line;
	}
	if (lines.length === 0) throw new EditProblem("There is no text to insert.");
	return lines;
}

const CLEARED = "bold,italic,underline,strikethrough,link,weightedFontFamily,foregroundColor,backgroundColor,fontSize";

/** New paragraphs in Docs' own styles. `at`: before a line break (`led`: they start with one), or an empty paragraph. */
function insertion(lines: readonly Line[], at: number, led: boolean, tab: string): Json[] {
	const where = tab ? { tabId: tab } : {};
	// A list item's depth is given in tabs. Google takes them out again when it makes the list.
	const texts = lines.map(({ depth, list, text }) => (list ? "\t".repeat(depth) : "") + text);
	const first = at + (led ? 1 : 0);
	const starts = texts.map((_one, i) => first + texts.slice(0, i).reduce((sum, one) => sum + one.length + 1, 0));
	const end = first + texts.join("\n").length;
	const range = (startIndex: number, endIndex: number) => ({ startIndex, endIndex, ...where });
	const requests: Json[] = [
		{ insertText: { location: { index: at, ...where }, text: (led ? "\n" : "") + texts.join("\n") } },
		// New text takes on the style of its neighbour: a heading's, a list's, a link's.
		{ deleteParagraphBullets: { range: range(first, end + 1) } },
		{ updateTextStyle: { range: range(first, end), textStyle: {}, fields: CLEARED } },
	];
	lines.forEach(({ depth, list, named, styles }, i) => {
		const start = starts[i] ?? first;
		const length = texts[i]?.length ?? 0;
		requests.push({
			updateParagraphStyle: {
				range: range(start, start + length + 1),
				paragraphStyle: { namedStyleType: named },
				fields: "namedStyleType,indentStart,indentFirstLine",
			},
		});
		const shift = start + (list ? depth : 0);
		for (const one of styles)
			requests.push({
				updateTextStyle: {
					range: range(shift + one.start, shift + one.end),
					textStyle: one.style,
					fields: one.fields,
				},
			});
	});
	// Lists last and from the end: making one takes its tabs out and shifts what follows.
	for (let last = lines.length - 1; last >= 0; last--) {
		const list = lines[last]?.list;
		if (!list) continue;
		let head = last;
		while (head > 0 && lines[head - 1]?.list === list) head--;
		requests.push({
			createParagraphBullets: {
				range: range(starts[head] ?? first, (starts[last] ?? first) + (texts[last]?.length ?? 0) + 1),
				bulletPreset: list === "bullet" ? "BULLET_DISC_CIRCLE_SQUARE" : "NUMBERED_DECIMAL_ALPHA_ROMAN",
			},
		});
		last = head;
	}
	return requests;
}

/** The one place `words` stand at, or why there isn't exactly one. */
function placeOf(paragraphs: readonly Paragraph[], words: string): { paragraph: Paragraph; at: number } {
	if (words === "") throw new EditProblem("Name the text an edit is about.");
	const places = paragraphs.flatMap((paragraph) => {
		const found = [];
		for (let at = paragraph.text.indexOf(words); at >= 0; at = paragraph.text.indexOf(words, at + words.length))
			found.push({ paragraph, at });
		return found;
	});
	const [place] = places;
	if (place && places.length === 1) return place;
	throw new EditProblem(
		place
			? `${JSON.stringify(words)} stands ${places.length} times in the document. Give more of the text around it.`
			: `${JSON.stringify(words)} isn't in the document. Copy the text exactly as outline_doc shows it, from one paragraph.`,
	);
}

/** The requests for `edits`, and none if one of them doesn't fit. */
export function planEdits(doc: Doc, edits: readonly Edit[], tabId = ""): Json[] {
	const tab = tabId ? doc.tabs.find(({ id }) => id === tabId) : doc.tabs[0];
	if (!tab) throw new EditProblem(`The document has no tab ${tabId}.`);
	const { id, paragraphs } = tab;
	const where = id ? { tabId: id } : {};
	const plan = (edit: Edit): { from: number; to: number; requests: Json[] } => {
		if ("find" in edit) {
			const { at, paragraph } = placeOf(paragraphs, edit.find);
			const from = paragraph.start + at;
			const to = from + edit.find.length;
			if (edit.find.includes("\n"))
				throw new EditProblem("`find` is about words in one paragraph, without its line break.");
			return {
				from,
				to,
				requests: [
					// The new words go in behind the first old character, to take on its style.
					...(edit.replace
						? [{ insertText: { location: { index: from + 1, ...where }, text: edit.replace } }]
						: []),
					...(edit.replace && to > from + 1
						? [
								{
									deleteContentRange: {
										range: {
											startIndex: from + 1 + edit.replace.length,
											endIndex: to + edit.replace.length,
											...where,
										},
									},
								},
							]
						: []),
					{
						deleteContentRange: {
							range: { startIndex: from, endIndex: edit.replace ? from + 1 : to, ...where },
						},
					},
				],
			};
		}
		if ("remove" in edit) {
			const { paragraph } = placeOf(paragraphs, edit.remove);
			const at = paragraphs.indexOf(paragraph);
			// The last paragraph of the document or of a cell keeps its line break.
			const last = paragraphs[at + 1]?.start !== paragraph.end || paragraphs[at + 1]?.cell !== paragraph.cell;
			const to = paragraph.end - (last ? 1 : 0);
			if (to <= paragraph.start) return { from: paragraph.start, to, requests: [] };
			return {
				from: paragraph.start,
				to,
				requests: [{ deleteContentRange: { range: { startIndex: paragraph.start, endIndex: to, ...where } } }],
			};
		}
		const paragraph =
			edit.after === "END"
				? paragraphs.findLast(({ cell }) => cell === "")
				: placeOf(paragraphs, edit.after).paragraph;
		if (!paragraph) throw new EditProblem("The document has no paragraph to write after.");
		const at = paragraph.end - 1;
		const led = edit.after !== "END" || paragraph.text !== "\n";
		return { from: at, to: at, requests: insertion(readMarkdown(edit.markdown), at, led, id) };
	};
	const planned = edits.map((edit, order) => ({ ...plan(edit), order }));
	// From the end, so that no edit moves the position of the next.
	// Of two at one place the later goes first, and so ends up behind.
	planned.sort((a, b) => b.from - a.from || b.to - a.to || b.order - a.order);
	planned.forEach(({ to }, i) => {
		const before = planned[i - 1];
		if (before && to > before.from) throw new EditProblem("Two edits are about the same text. Make them one.");
	});
	return planned.flatMap(({ requests }) => requests);
}
