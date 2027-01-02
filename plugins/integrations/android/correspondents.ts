// Contact labels as in Plain Desktop lib/contact/name-resolution.ts. Only group exact, unambiguous matches.
import { phoneNumber } from "./connection.ts";
import type { Correspondents, Thread } from "./contract.ts";

export function contactIndex(contacts: Correspondents) {
	const index = new Map<string, Correspondents[number] | null>();
	for (const contact of contacts) {
		for (const raw of contact.numbers) {
			const number = phoneNumber(raw);
			if (!number) continue;
			const previous = index.get(number);
			if (previous === undefined) index.set(number, contact);
			else if (previous?.id !== contact.id) index.set(number, null);
		}
	}
	return index;
}
export type Names = ReturnType<typeof contactIndex>;
export type Person = { name: string; threads: Thread[] };
export function sender(t: Thread) {
	return t.addresses.join(", ") || t.address || "Unknown sender";
}
export function people(threads: Thread[], names: Names) {
	const groups = new Map<string, Person>();
	for (const t of threads) {
		const number = t.addresses.length <= 1 ? phoneNumber(sender(t)) : "";
		const contact = names.get(number);
		// Keep group chats and unknown senders distinct. A label never chooses a recipient.
		const key = contact ? `contact:${contact.id}` : number ? `number:${number}` : `thread:${t.id}`;
		const name =
			contact?.name ||
			(t.addresses.length > 1 ? t.addresses.map((a) => names.get(phoneNumber(a))?.name || a).join(", ") : sender(t));
		const person = groups.get(key) ?? { name, threads: [] };
		person.threads.push(t);
		groups.set(key, person);
	}
	return [...groups.values()];
}
