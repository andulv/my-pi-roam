import type { Context } from "@earendil-works/pi-roam/v1";
import type { Client } from "./client.ts";

// Keep just the first page of each folder and a few chats while Messages is open.
// Share pending requests too, but never remember an error or cache a mutation.
function firstPages<A extends object, T>(read: (args: A, ctx: Context) => Promise<T>) {
	const pages = new Map<string, Promise<T>>();
	return (args: A, ctx: Context) => {
		if ("offset" in args && args.offset) return read(args, ctx);
		const key = JSON.stringify(args);
		const existing = pages.get(key);
		if (existing) return existing;
		const result = read(args, ctx);
		const oldest = pages.keys().next().value;
		if (pages.size >= 6 && oldest !== undefined) pages.delete(oldest);
		pages.set(key, result);
		void result.catch(() => {
			if (pages.get(key) === result) pages.delete(key);
		});
		return result;
	};
}
export function messagePages(manage: Client["manage"], revision: number) {
	return {
		revision,
		threads: firstPages(manage.threads),
		recentTexts: firstPages(manage.recentTexts),
		smsPage: firstPages(manage.smsPage),
		texts: firstPages(manage.texts),
	};
}
export type Reader = { held: Client["held"]; manage: ReturnType<typeof messagePages> };
