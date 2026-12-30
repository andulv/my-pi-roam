import type { AssistantMessage } from "@earendil-works/pi-roam/v1/worker";

type Mark = { end: number; url: string };
type Block = { text: string; marks: Mark[]; sources?: unknown[] };
function record(x: unknown): x is Record<string, unknown> {
  return !!x && typeof x === "object";
}

function add(block: Block, end: number, url: unknown) {
  if (typeof url !== "string" || !/^https?:\/\//i.test(url) || /[\s<>\\]/.test(url)) return;
  if (!Number.isSafeInteger(end) || end < 1 || end > block.text.length) return;
  let parsed: URL;
  try { parsed = new URL(url); } catch { return; }
  if (parsed.username || parsed.password) return;
  const link = parsed.href.replaceAll("(", "%28").replaceAll(")", "%29");
  if (!block.marks.some(m => m.end === end && m.url === link)) block.marks.push({end, url: link});
}

// Keep only answer text and URL locations, never raw events, search excerpts or reasoning.
export function citations() {
  const blocks = new Map<number, Block>();
  let closed = false;
  function event(e: unknown) {
    if (closed) return;
    if (!record(e)) return;
    if (e.type === "message_start" || e.type === "response.created") blocks.clear();
    if (typeof e.index === "number") {
      const b = e.content_block;
      if (e.type === "content_block_start" && record(b) && b.type === "text") {
        const block: Block = { text: typeof b.text === "string" ? b.text : "", marks: [] };
        blocks.set(e.index, block);
        if (Array.isArray(b.citations)) for (const c of b.citations) {
          if (record(c) && c.type === "web_search_result_location") (block.sources ??= []).push(c.url);
        }
      }
      const block = blocks.get(e.index), d = e.delta;
      if (!block || e.type !== "content_block_delta" || !record(d)) return;
      if (d.type === "text_delta" && typeof d.text === "string") block.text += d.text;
      if (d.type === "citations_delta" && record(d.citation) && d.citation.type === "web_search_result_location") {
        (block.sources ??= []).push(d.citation.url);
      }
    }
    // Responses emits the finalized text and its annotations together.
    const item = e.item;
    if (e.type !== "response.output_item.done" || typeof e.output_index !== "number" ||
        !record(item) || item.type !== "message" || !Array.isArray(item.content)) return;
    const block: Block = { text: "", marks: [] };
    for (const part of item.content) {
      if (!record(part) || part.type !== "output_text" || typeof part.text !== "string") return;
      const start = block.text.length;
      block.text += part.text;
      if (!Array.isArray(part.annotations)) continue;
      const chars = Array.from(part.text);
      for (const a of part.annotations) {
        if (!record(a) || a.type !== "url_citation" || typeof a.end_index !== "number" ||
            !Number.isSafeInteger(a.end_index) || a.end_index < 1 || a.end_index > chars.length) continue;
        const prefix = chars.slice(0, a.end_index).join("");
        if (typeof a.url === "string" && prefix.includes(`](${a.url})`)) continue;
        add(block, start + prefix.trimEnd().length, a.url);
      }
    }
    blocks.set(e.output_index, block);
  }
  function apply(message: Pick<AssistantMessage, "content" | "stopReason">) {
    const ordered = [...blocks.entries()].sort(([a],[b]) => a-b).map(([,b]) => b);
    closed = true;
    blocks.clear();
    if (message.stopReason !== "stop" && message.stopReason !== "length") return;
    const texts = message.content.filter(p => p.type === "text");
    // If normalization changed the boundaries, do not guess which claim to cite.
    if (!ordered.some(b => b.marks.length || b.sources?.length)) return;
    if (texts.length !== ordered.length || texts.some((t,i) => t.text !== ordered[i].text)) return;
    const numbers = new Map<string, number>();
    let index = 0;
    message.content = message.content.map(part => {
      if (part.type !== "text") return part;
      const block = ordered[index++];
      // Claude cites the text block, even when a citation delta arrives before its text.
      for (const url of block.sources ?? []) add(block, block.text.trimEnd().length, url);
      const { marks } = block;
      if (!marks.length) return part;
      let text = "", last = 0;
      for (const {end, url} of marks.sort((a,b) => a.end-b.end)) {
        if (!numbers.has(url)) numbers.set(url, numbers.size+1);
        text += part.text.slice(last, end) + ` [[${numbers.get(url)}]](${url})`;
        last = end;
      }
      return { ...part, text: text + part.text.slice(last) };
    });
  }
  return {event, apply};
}
