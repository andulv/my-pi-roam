import { INPUT_ENTRY, inputAuthor, inputMentions, saidParts } from "@earendil-works/pi-roam/v1/harness";
import { ChatEntry } from "@earendil-works/pi-roam/v1/sessions";
import type { EntryRecord } from "@earendil-works/pi-roam/v1/web";

export type Id = EntryRecord["id"];
export type Turn = {
	id: Id;
	number: number;
	title: string;
	start: number;
	end: number;
	answer: string;
	complete?: boolean;
	rounds: number;
	calls: number;
	failed: number;
	input: number;
	cached: number;
	output: number;
	cost: number;
};

type Row = Turn | { id: Id; sender: string; title: string } | { id: Id; marker: string };
export type Outline = { stats: typeof counts; rows: Row[]; count: number; userCount: number; active?: Turn; last?: Id };
const counts = { turns: 0, replies: 0, tools: 0, failures: 0, attachments: 0, compactions: 0 };
export const empty: Outline = { rows: [], count: 0, userCount: 0, stats: counts };

function preview(text: string) {
	const line = text.trim().replace(/\s+/g, " ");
	return line.length > 400 ? `${line.slice(0, 400)}…` : line;
}

// History pages and the live window can split a turn. Copy only the unfinished
// turn so appending a new snapshot never double-counts an earlier response.
export function append(base: Outline, entries: readonly EntryRecord[]): Outline {
	let { count, userCount, last, active } = base;
	const rows = base.rows.slice();
	const stats = { ...base.stats };
	if (active) {
		const index = rows.lastIndexOf(active);
		active = { ...active };
		rows[index] = active;
	}
	for (const entry of entries) {
		const { id, kind } = entry;
		if (last !== undefined && id <= last) continue;
		last = id;
		const message = entry.model?.[0];
		if (kind === "pi.compaction" || kind === "pi.reset") {
			if (kind === "pi.compaction") stats.compactions++;
			rows.push({ id, marker: kind === "pi.compaction" ? "Context compacted" : "Context reset" });
			continue;
		}
		const chat = ChatEntry.is(entry) ? entry.data : undefined;
		if (chat || kind === INPUT_ENTRY || kind === "pi.user") {
			const content = message?.role === "user" ? message.content : "";
			const parts = typeof content === "string" ? [] : kind === INPUT_ENTRY ? saidParts(content, entry) : content;
			const text =
				typeof content === "string"
					? content
					: parts.map((part) => (part.type === "text" ? part.text : "")).join(" ");
			if (!chat) stats.turns++;
			stats.attachments +=
				parts.filter((part) => part.type === "image").length +
				(chat?.mentions?.length ?? inputMentions(entry).length);
			count++;
			const title = preview(chat?.said ?? text) || "Attachment";
			const author = inputAuthor(entry);
			if (author && author.kind !== "person") {
				const role =
					author.kind === "agent"
						? "Session"
						: author.kind === "plugin"
							? "Plugin"
							: author.kind === "conversation" && author.main
								? "Main agent"
								: "Subagent";
				const sender = author.name ? `${role} · ${author.name}` : role;
				rows.push({ id, sender, title });
				// Reports during tool use belong to the ongoing prompt, but a new
				// agent exchange must not overwrite an already completed answer.
				if (active?.complete) active = undefined;
				continue;
			}
			const turn: Turn = {
				id,
				number: ++userCount,
				title,
				start: chat?.sentAt ?? message?.timestamp ?? 0,
				end: 0,
				answer: "",
				rounds: 0,
				calls: 0,
				failed: 0,
				input: 0,
				cached: 0,
				output: 0,
				cost: 0,
			};
			rows.push(turn);
			// Person-to-person chat doesn't take over an ongoing agent run.
			if (!chat) active = turn;
			continue;
		}
		if (kind === "pi.assistant" && message?.role === "assistant") {
			stats.replies++;
			const calls = message.content.filter((p) => p.type === "toolCall").length;
			stats.tools += calls;
			if (!active) continue;
			active.rounds++;
			if (message.stopReason) active.complete = message.stopReason !== "toolUse" && !calls;
			active.end = message.timestamp + (message.durationMs ?? 0);
			const part = message.content.find((p) => p.type === "text" && p.text.trim());
			if (part?.type === "text") {
				active.answer = preview(
					part.text
						.trim()
						.split("\n", 1)[0]
						.replace(/^#+\s*|\*\*|__|`/g, ""),
				);
			}
			active.calls += calls;
			const usage = message.usage;
			if (usage) {
				active.input += usage.input + usage.cacheRead + usage.cacheWrite;
				active.cached += usage.cacheRead;
				active.output += usage.output;
				active.cost += usage.cost?.total ?? 0;
			}
		} else if (kind === "pi.tool-result" && message?.role === "toolResult") {
			if (message.isError) stats.failures++;
			if (!active) continue;
			if (message.isError) active.failed++;
			active.end = Math.max(active.end, message.timestamp);
		}
	}
	return { rows, count, userCount, active, last, stats };
}
