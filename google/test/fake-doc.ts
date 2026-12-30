// A small Google Doc that applies batchUpdate requests by the API's rules: text takes on its neighbour's style, a new
// line break copies its paragraph, making a list takes the leading tabs out as its depth.
import type { Json } from "../json.ts";

type Char = { c: string; style: Json; named?: string; list?: string };
type Range = { startIndex: number; endIndex: number };

export class FakeDoc {
	chars: Char[] = [];
	revision = 1;
	constructor(...paragraphs: { text: string; named?: string; list?: string; style?: Json }[]) {
		for (const { list, named = "NORMAL_TEXT", style = {}, text } of paragraphs) {
			for (const c of text) this.chars.push({ c, style });
			this.chars.push({ c: "\n", style, named, ...(list ? { list } : {}) });
		}
	}
	/** The paragraphs' line breaks that `range` touches. */
	#breaks({ endIndex, startIndex }: Range): number[] {
		const found: number[] = [];
		let start = 1;
		this.chars.forEach(({ c }, i) => {
			if (c !== "\n") return;
			const end = i + 2;
			if (start < endIndex && end > startIndex) found.push(i);
			start = end;
		});
		return found;
	}
	apply(requests: readonly Json[]): void {
		for (const request of requests) this.#one(request as Record<string, never>);
		this.revision++;
	}
	#one({
		createParagraphBullets,
		deleteContentRange,
		deleteParagraphBullets,
		insertText,
		updateParagraphStyle,
		updateTextStyle,
	}: Record<string, Json>): void {
		const size = this.chars.length;
		const check = ({ endIndex, startIndex }: Range) => {
			if (!(startIndex >= 1 && endIndex > startIndex && endIndex <= size + 1))
				throw new Error(`Invalid range ${startIndex}-${endIndex} of ${size + 1}`);
		};
		if (insertText) {
			const { index } = insertText.location as { index: number };
			if (index < 1 || index > size) throw new Error(`Index ${index} must be less than the end index`);
			const i = index - 1;
			const own = this.chars.slice(i).find(({ c }) => c === "\n");
			const before = this.chars[i - 1];
			const style = before && before.c !== "\n" ? before.style : (this.chars[i]?.style ?? {});
			const added = [...String(insertText.text)].map(
				(c): Char => (c === "\n" ? { ...own, c, style } : { c, style }),
			);
			this.chars.splice(i, 0, ...added);
		} else if (deleteContentRange) {
			const range = deleteContentRange.range as Range;
			check(range);
			if (range.endIndex === size + 1) throw new Error("The last line break can't be deleted");
			this.chars.splice(range.startIndex - 1, range.endIndex - range.startIndex);
		} else if (updateTextStyle) {
			const range = updateTextStyle.range as Range;
			check(range);
			const fields = String(updateTextStyle.fields).split(",");
			for (const char of this.chars.slice(range.startIndex - 1, range.endIndex - 1)) {
				const kept = Object.entries(char.style).filter(([key]) => !fields.includes(key));
				char.style = { ...Object.fromEntries(kept), ...(updateTextStyle.textStyle as Json) };
			}
		} else if (updateParagraphStyle) {
			const range = updateParagraphStyle.range as Range;
			check(range);
			for (const i of this.#breaks(range)) {
				const char = this.chars[i];
				if (char) char.named = String((updateParagraphStyle.paragraphStyle as Json).namedStyleType);
			}
		} else if (deleteParagraphBullets) {
			const range = deleteParagraphBullets.range as Range;
			check(range);
			for (const i of this.#breaks(range)) delete this.chars[i]?.list;
		} else if (createParagraphBullets) {
			const range = createParagraphBullets.range as Range;
			check(range);
			for (const i of this.#breaks(range).reverse()) {
				let start = i;
				while (start > 0 && this.chars[start - 1]?.c !== "\n") start--;
				let tabs = 0;
				while (this.chars[start + tabs]?.c === "\t") tabs++;
				const char = this.chars[i];
				if (char) char.list = `${String(createParagraphBullets.bulletPreset).split("_")[0]} ${tabs}`;
				this.chars.splice(start, tabs);
			}
		} else throw new Error("Unknown request");
	}
	/** One line per paragraph: what it is, then its text with `<style:…>` around styled words. */
	show(): string[] {
		const lines: string[] = [];
		let line = "";
		let open = "";
		for (const { c, list, named, style } of this.chars) {
			const now = c === "\n" ? "" : Object.keys(style).sort().join("+");
			if (now !== open) line += (open ? ">" : "") + (now ? `<${now}:` : "");
			open = now;
			if (c !== "\n") {
				line += c;
				continue;
			}
			lines.push([named === "NORMAL_TEXT" ? "" : named, list && `(${list})`, line].filter(Boolean).join(" "));
			line = "";
		}
		return lines;
	}
	/** As `read_doc` answers it. */
	answer(): Json {
		const content: Json[] = [{ endIndex: 1, sectionBreak: {} }];
		let start = 1;
		let words = "";
		this.chars.forEach(({ c, list, named }, i) => {
			words += c;
			if (c !== "\n") return;
			content.push({
				startIndex: start,
				endIndex: i + 2,
				paragraph: {
					elements: [{ startIndex: start, endIndex: i + 2, textRun: { content: words } }],
					paragraphStyle: { namedStyleType: named },
					...(list ? { bullet: { listId: "l" } } : {}),
				},
			});
			start = i + 2;
			words = "";
		});
		return { content: { title: "Plan", revisionId: `r${this.revision}`, body: { content } } };
	}
}
