import { readdir } from "node:fs/promises";
import { join } from "node:path";
import type { Command, Letter, Row } from "./contract.ts";
import { execute, MailError } from "./process.ts";

const help =
	"Read-only Notmuch. Supply native arguments as an array, options before the query. Topics: search, show, count, address, search-terms. File, configuration, decryption and raw options are not available. Use --format=json for structured results.";
const common = /^--(?:format=(?:text|json)|sort=(?:newest|oldest)-first|exclude=(?:true|false))$/;
const paging = /^--(?:offset=-?\d+|limit=\d+|duplicate=\d+)$/;
const allowed = {
	search: [common, paging, /^--(?:output=(?:summary|threads|messages|tags)|exclude=(?:all|flag))$/],
	show: [common, paging, /^--(?:(?:entire-thread|body)=(?:true|false)|part=\d+|include-html)$/],
	count: [/^--(?:lastmod|output=(?:threads|messages|files)|exclude=(?:true|false))$/],
	address: [common, /^--(?:output=(?:sender|recipients|count|address)|deduplicate=(?:no|mailbox|address))$/],
};
function quote(s: string) {
	if (!s || /[\0\r\n]/.test(s)) throw new MailError("Invalid identifier.");
	return `"${s.replaceAll('"', '""')}"`;
}
export async function run(root: string, command: Command, args: string[]) {
	if (command === "help") {
		const topic = args[0];
		if (!topic) return help;
		if (args.length !== 1 || !["search", "show", "count", "address", "search-terms"].includes(topic))
			throw new MailError(help);
		return (await execute(root, "notmuch", ["help", topic]))
			.toString()
			.replace(new RegExp(`.${String.fromCharCode(8)}`, "g"), "");
	}
	const opts: string[] = [],
		terms: string[] = [];
	let ended = false;
	for (const arg of args) {
		if (arg.includes("\0")) throw new MailError("Invalid argument.");
		if (!ended && arg === "--") {
			ended = true;
			continue;
		}
		if (!ended && arg.startsWith("--")) {
			if (!allowed[command].some((r) => r.test(arg))) throw new MailError(`Unsupported option. ${help}`);
			opts.push(arg);
		} else terms.push(arg);
	}
	if (!terms.length) terms.push("*");
	if (command === "show") opts.unshift("--decrypt=false");
	const value = (await execute(root, "notmuch", [command, ...opts, "--", ...terms])).toString();
	// show embeds absolute file names, even with --body=false.
	if (command === "show" && opts.includes("--format=json"))
		return JSON.stringify(JSON.parse(value), (k, v) => (k === "filename" && Array.isArray(v) ? undefined : v));
	return value.replaceAll(`${root}/`, "");
}
const text = async (root: string, args: string[], input?: string) =>
	(await execute(root, "notmuch", args, { input, limit: 8 * 1024 * 1024 })).toString();
export async function folders(root: string) {
	const names: string[] = [];
	async function walk(dir: string, prefix: string) {
		const entries = await readdir(dir, { withFileTypes: true });
		const box = entries.some((e) => e.isDirectory() && e.name === "cur");
		if (box && prefix) names.push(prefix);
		for (const e of entries)
			if (e.isDirectory() && !(box && ["cur", "new", "tmp"].includes(e.name)))
				await walk(join(dir, e.name), prefix ? `${prefix}/${e.name}` : e.name);
	}
	await walk(join(root, "Maildir"), "");
	names.sort((a, b) => Number(/^inbox$/i.test(b)) - Number(/^inbox$/i.test(a)) || a.localeCompare(b));
	if (!names.length) return [];
	const queries = names.flatMap((n) => [`folder:${quote(n)}`, `folder:${quote(n)} and tag:unread`]);
	const counts = (await text(root, ["count", "--batch"], `${queries.join("\n")}\n`)).trim().split("\n").map(Number);
	return names.map((name, i) => ({ name, total: counts[i * 2], unread: counts[i * 2 + 1] }));
}
type Message = { id: string; headers: Record<string, string>; timestamp: number; tags: string[]; body?: Part[] };
type Part = {
	id: number;
	filename?: string;
	"content-length"?: number;
	"content-type": string;
	"content-disposition"?: string;
	content?: string | Part[];
};
async function show(root: string, query: string, body: boolean) {
	const raw = await text(root, [
		"show",
		"--decrypt=false",
		"--format=json",
		"--entire-thread=false",
		body ? "--include-html" : "--body=false",
		"--",
		query,
	]);
	return (JSON.parse(raw) as unknown[])
		.flat(Infinity)
		.filter((m): m is Message => !!m && typeof m === "object" && "headers" in m);
}
export async function list(
	root: string,
	{ folder, query, offset, threads }: { folder: string; query: string; offset: number; threads: boolean },
) {
	const q = query.trim();
	const term = folder ? `folder:${quote(folder)}${q ? ` and (${q})` : ""}` : q || "*";
	const raw = await text(root, [
		"search",
		"--format=json",
		`--output=${threads ? "summary" : "messages"}`,
		`--offset=${offset}`,
		"--limit=41",
		"--",
		term,
	]);
	const hits = JSON.parse(raw);
	const more = hits.length > 40;
	hits.length = Math.min(hits.length, 40);
	const flags = (tags: string[]) => ({ unread: tags.includes("unread"), attachment: tags.includes("attachment") });
	let rows: Row[];
	if (threads) {
		rows = hits.map(
			(t: {
				thread: string;
				subject: string;
				authors: string;
				timestamp: number;
				total: number;
				tags: string[];
			}) => ({
				id: t.thread,
				subject: t.subject,
				from: t.authors,
				date: t.timestamp,
				count: t.total,
				...flags(t.tags),
			}),
		);
	} else {
		const ids: string[] = hits;
		const byId = new Map<string, Row>();
		if (ids.length)
			for (const m of await show(root, ids.map((id) => `id:${quote(id)}`).join(" or "), false))
				byId.set(m.id, {
					id: m.id,
					subject: m.headers.Subject ?? "",
					from: m.headers.From ?? "",
					date: m.timestamp,
					count: 1,
					...flags(m.tags),
				});
		rows = ids.flatMap((id) => byId.get(id) ?? []);
	}
	return { rows, more };
}
function letter(m: Message): Letter {
	const plain: string[] = [],
		html: string[] = [],
		files: Letter["files"] = [];
	function visit(p: Part) {
		const type = p["content-type"];
		if (p.filename || p["content-disposition"] === "attachment") {
			files.push({ part: p.id, name: p.filename || `Part ${p.id}`, size: p["content-length"] ?? 0 });
			return;
		}
		if (typeof p.content === "string") {
			if (type === "text/plain") plain.push(p.content);
			if (type === "text/html") html.push(p.content);
		} else if (Array.isArray(p.content)) for (const child of p.content) visit(child);
	}
	for (const p of m.body ?? []) visit(p);
	return {
		id: m.id,
		subject: m.headers.Subject ?? "",
		from: m.headers.From ?? "",
		to: m.headers.To ?? "",
		cc: m.headers.Cc ?? "",
		date: m.timestamp,
		plain: plain.join("\n"),
		html: html.join("\n"),
		files,
	};
}
export async function openMail(root: string, id: string, thread: boolean) {
	if (thread && !/^[a-f\d]+$/i.test(id)) throw new MailError("Invalid conversation.");
	const result = await show(root, thread ? `thread:${id}` : `id:${quote(id)}`, true);
	return result.map(letter).sort((a, b) => b.date - a.date);
}
export async function download(root: string, id: string, part: number) {
	const [m] = await openMail(root, id, false);
	if (!m?.files.some((f) => f.part === part)) throw new MailError("Attachment not found.");
	return new Uint8Array(
		await execute(
			root,
			"notmuch",
			["show", "--decrypt=false", "--format=raw", `--part=${part}`, "--", `id:${quote(id)}`],
			{ limit: 12 * 1024 * 1024 },
		),
	);
}
