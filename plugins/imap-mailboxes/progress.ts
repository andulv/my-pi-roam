import { readdir, stat } from "node:fs/promises";
import { join } from "node:path";
import type { Progress, Transfer } from "./contract.ts";

// A snapshot of complete Maildir deliveries, not the number of unique Notmuch messages.
// Only read changed directories, on demand during the initial import. Ignore tmp and symlinks.
export class ImportProgress {
	readonly started = Date.now();
	private changed = this.started;
	private counts = new Map<string, { mtime: bigint; count: number }>();
	private sampled = 0;
	private pending?: Promise<void> | undefined;
	private downloaded = 0;
	private folders = 0;
	private processed = 0;
	private total = 0;
	private measured = false;
	private transfer?: Transfer;
	counters = syncCounter((uploaded, flags, received, boxes, finished) => {
		const last = this.transfer;
		const stage = finished
			? "Finishing sync"
			: uploaded > (last?.uploaded ?? 0)
				? "Uploading"
				: flags > (last?.flags ?? 0)
					? "Updating flags"
					: received > (last?.received ?? 0)
						? "Downloading"
						: "Checking folders";
		if (
			last &&
			!finished &&
			uploaded === last.uploaded &&
			flags === last.flags &&
			received === last.received &&
			boxes === last.boxes
		)
			return;
		this.transfer = { uploaded, flags, received, boxes, stage };
		this.changed = Date.now();
	});
	async measure(root: string, final = false) {
		if (this.pending) {
			if (!final) return this.pending;
			await this.pending;
		}
		if (!final && Date.now() - this.sampled < 1500) return;
		this.pending = this.scan(join(root, "Maildir"))
			.catch(() => {
				/* Progress must never stop the import. */
			})
			.finally(() => {
				this.pending = undefined;
				this.sampled = Date.now();
			});
		return this.pending;
	}
	private async scan(path: string) {
		let downloaded = 0,
			folders = 0;
		const visit = async (dir: string): Promise<void> => {
			const dirs = (await readdir(dir, { withFileTypes: true })).filter((d) => d.isDirectory());
			const box = dirs.some((d) => d.name === "cur") && dirs.some((d) => d.name === "new");
			if (box) folders++;
			for (const { name } of dirs) {
				const sub = join(dir, name);
				if (box && name === "tmp") continue;
				if (!box || (name !== "cur" && name !== "new")) {
					await visit(sub);
					continue;
				}
				const mtime = (await stat(sub, { bigint: true })).mtimeNs;
				let entry = this.counts.get(sub);
				if (entry?.mtime !== mtime) {
					entry = {
						mtime,
						count: (await readdir(sub, { withFileTypes: true })).filter(
							(f) => f.isFile() && !f.name.startsWith("."),
						).length,
					};
					this.counts.set(sub, entry);
				}
				downloaded += entry.count;
			}
		};
		await visit(path);
		if (downloaded !== this.downloaded || folders !== this.folders) this.changed = Date.now();
		this.downloaded = downloaded;
		this.folders = folders;
		this.measured = true;
	}
	indexing() {
		this.changed = Date.now();
	}
	update = (processed: number, total: number) => {
		if (processed > this.processed) {
			this.changed = Date.now();
			this.processed = processed;
			this.total = total;
		}
	};
	snapshot(): Progress {
		const now = Date.now();
		return {
			...(this.transfer && { transfer: this.transfer }),
			seconds: Math.floor((now - this.started) / 1000),
			quiet: Math.floor((now - this.changed) / 1000),
			downloaded: this.downloaded,
			folders: this.folders,
			measured: this.measured,
			processed: this.processed,
			total: this.total,
		};
	}
}

// `notmuch new --verbose` outputs `N/total: path` (or just `N: path` on later runs).
// Never collect paths or let verbose output fill the normal command response buffer.
export function indexCounter(report: (done: number, total: number) => void) {
	let prefix = "";
	return (chunk: Buffer) => {
		const parts = chunk.toString("utf8").split(/\r?\n/);
		for (const [i, part] of parts.entries()) {
			prefix = (prefix + part.slice(0, 48)).slice(0, 48);
			if (i === parts.length - 1) break;
			const m = /^(\d{1,10})(?:\/(\d{1,10}))?: /.exec(prefix);
			if (m) report(Number(m[1]), Number(m[2] ?? 0));
			prefix = "";
		}
	};
}

// Cumulative mbsync console counters. The denominators grow while each mailbox
// is discovered, so only the completed numerators are useful. No paths or logs.
export function syncCounter(
	report: (uploaded: number, flags: number, received: number, boxes: number, finished: boolean) => void,
) {
	let line = "";
	return (chunk: Buffer) => {
		for (const [i, part] of chunk
			.toString("utf8")
			.split(/[\r\n]/)
			.entries()) {
			line = ((i ? "" : line) + part.slice(0, 256)).slice(0, 256);
			// A redraw begins with CR but needn't end in one until the next update.
			const live =
				/^C: +\d+\/\d+ +B: +(\d+)\/\d+ +F: +\+(\d+)\/\d+ +\*(\d+)\/\d+ +#\d+\/\d+ +-\d+\/\d+ +N: +\+(\d+)\//.exec(
					line,
				);
			const final = /^Channels: +\d+ +Boxes: +(\d+) +Far: +\+(\d+) +\*(\d+) +#\d+ +-\d+ +Near: +\+(\d+) /.exec(line);
			const m = live ?? final;
			if (m) report(Number(m[2]), Number(m[3]), Number(m[4]), Number(m[1]), !!final);
		}
	};
}
