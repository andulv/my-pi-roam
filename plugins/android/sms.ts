import { obj } from "@earendil-works/pi-roam/v1";
import { Conversations, Texts } from "./contract.ts";
import { type Phone, PhoneError } from "./plainapp.ts";
export async function conversations(p: Phone, offset: number) {
	const data = await p.query(
		obj({ smsConversations: Conversations }),
		`query Conversations($offset:Int!){smsConversations(query:"",offset:$offset,limit:31){id address addresses snippet lastMessageAt messageCount read}}`,
		{ offset },
	);
	return data.smsConversations;
}
export async function texts(p: Phone, id: string, offset: number) {
	if (!/^\d+$/.test(id)) throw new PhoneError("badReply");
	const data = await p.query(
		obj({ sms: Texts }),
		`query Messages($offset:Int!,$filter:String!){sms(query:$filter,offset:$offset,limit:30){id address threadId body sentAt type isMms}}`,
		{ offset, filter: `thread_id:${id}` },
	);
	if (data.sms.some((m) => m.threadId !== id)) throw new PhoneError("badReply");
	return data.sms.sort((a, b) => Date.parse(b.sentAt) - Date.parse(a.sentAt));
}
