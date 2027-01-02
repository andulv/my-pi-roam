import { arr, int, obj, type Schema, type Static, str } from "@earendil-works/pi-roam/v1";
import type { Book, Card, Correspondents } from "./contract.ts";
import type { Phone } from "./plainapp.ts";

const values = arr(obj({ value: str() }));
const contact = obj({
	id: str(),
	firstName: str(),
	middleName: str(),
	lastName: str(),
	phoneNumbers: values,
	emails: values,
});
const call = obj({ id: str(), name: str(), number: str(), type: str(), startedAt: str(), durationSec: int() });
export async function cards(
	p: Phone,
	{ kind, offset, query }: { kind: Book; offset: number; query: string },
): Promise<Card[]> {
	async function read<S extends Schema>(schema: S, field: string, fields: string, sort = ""): Promise<Static<S>[]> {
		const data = await p.query(
			obj({ items: arr(schema) }),
			`query Browse($offset:Int!,$query:String!){items:${field}(query:$query,offset:$offset,limit:21${sort}){${fields}}}`,
			{ offset, query },
		);
		return data.items as Static<S>[];
	}
	const empty = { date: "", detail: "", numbers: [] };
	switch (kind) {
		case "Apps":
			return (
				await read(
					obj({ id: str(), name: str(), type: str(), version: str(), updatedAt: str() }),
					"packages",
					"id name type version updatedAt",
					",sortBy:NAME_ASC",
				)
			).map((v) => ({
				...empty,
				id: v.id,
				title: v.name || v.id,
				subtitle: [v.type, v.version, v.id].join(" · "),
				date: v.updatedAt,
			}));
		case "Feed entries":
			return (
				await read(
					obj({ id: str(), title: str(), url: str(), author: str(), publishedAt: str() }),
					"feedEntries",
					"id title url author publishedAt",
				)
			).map((v) => ({
				...empty,
				id: v.id,
				title: v.title || v.url,
				subtitle: v.author,
				date: v.publishedAt,
				detail: /^https?:\/\//i.test(v.url) ? v.url : "",
			}));
		case "Notes":
			return (
				await read(
					obj({ id: str(), title: str(), content: str(), updatedAt: str() }),
					"notes",
					"id title content updatedAt",
				)
			).map((v) => ({
				...empty,
				id: v.id,
				title: v.title || "Untitled",
				subtitle: v.content.slice(0, 80),
				date: v.updatedAt,
				detail: v.content,
			}));
		case "Contacts":
			return (
				await read(contact, "contacts", "id firstName middleName lastName phoneNumbers {value} emails {value}")
			).map((v) => ({
				...empty,
				id: v.id,
				title: [v.firstName, v.middleName, v.lastName].filter(Boolean).join(" ") || "Unnamed contact",
				subtitle: v.emails.map((e) => e.value).join(" · "),
				numbers: v.phoneNumbers.map((n) => n.value),
			}));
		case "Calls":
			return (await read(call, "calls", "id name number type startedAt durationSec")).map((v) => {
				const type = v.type.charAt(0) + v.type.slice(1).toLowerCase().replaceAll("_", " ");
				const duration =
					v.durationSec < 60
						? `${v.durationSec} s`
						: `${Math.floor(v.durationSec / 60)} min ${v.durationSec % 60} s`;
				return {
					...empty,
					id: v.id,
					title: v.name || type,
					subtitle: [v.name && type, duration].filter(Boolean).join(" · "),
					date: v.startedAt,
					numbers: [v.number],
				};
			});
	}
}

// Plain Desktop hooks/contacts.ts, limited to names and numbers. Never delay SMS reads on this lookup.
export async function smsContacts(p: Phone): Promise<Correspondents> {
	const { contacts } = await p.query(
		obj({
			contacts: arr(
				obj({
					id: str(),
					contactId: str(),
					firstName: str(),
					middleName: str(),
					lastName: str(),
					phoneNumbers: arr(obj({ value: str(), normalizedNumber: str() })),
				}),
			),
		}),
		`query SmsContacts {contacts(query:"",offset:0,limit:5000){id contactId firstName middleName lastName phoneNumbers {value normalizedNumber}}}`,
	);
	return contacts
		.map((c) => ({
			id: /^[1-9]\d*$/.test(c.contactId) ? c.contactId : `raw:${c.id}`,
			name: [c.firstName, c.middleName, c.lastName].filter(Boolean).join(" ").trim(),
			numbers: c.phoneNumbers.flatMap((n) => [n.value, n.normalizedNumber].filter(Boolean)),
		}))
		.filter((c) => c.name && c.numbers.length);
}
