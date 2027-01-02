import { bool, obj, str } from "@earendil-works/pi-roam/v1";
import { phoneNumber } from "./connection.ts";
import { Conversations, chatPageSize, type Outgoing, Sims, type SmsBox, SmsPage, Texts } from "./contract.ts";
import { type Phone, PhoneError } from "./plainapp.ts";

const fields = "id address threadId body sentAt type isMms";
export async function conversations(p: Phone, offset: number, archived: boolean) {
	const list = archived ? "archivedSmsConversations" : "smsConversations";
	const data = await p.query(
		obj({ items: Conversations }),
		`query Conversations($offset:Int!){items:${list}(query:"",offset:$offset,limit:${chatPageSize + 1}){id address addresses lastMessageAt messageCount read}}`,
		{ offset },
	);
	return data.items;
}
// Filter messages on the phone, not the latest snippet of each conversation on one page.
export async function smsPage(p: Phone, box: SmsBox, offset: number) {
	const filter = box === "TRASH" ? "trash:true" : `type:${box}`;
	const data = await p.query(
		SmsPage,
		`query Folder($offset:Int!,$filter:String!){
 items:sms(query:$filter,offset:$offset,limit:30){${fields}}
 total:smsCount(query:$filter)
 }`,
		{ offset, filter },
	);
	if (box !== "TRASH" && data.items.some((m) => m.type !== box)) throw new PhoneError("badReply");
	return data;
}
function threadFilter(id: string, archived: boolean) {
	if (!/^\d+$/.test(id)) throw new PhoneError("badReply");
	return `thread_id:${id}${archived ? " archived:1" : ""}`;
}
// One GraphQL request for the visible page, not a round trip for each participant.
export async function recentTexts(p: Phone, ids: string[], archived: boolean) {
	if (!ids.length || ids.length > chatPageSize) throw new PhoneError("badReply");
	const keys = ids.map((_, i) => `chat${i}`);
	const args = keys.map((k) => `$${k}:String!`).join(",");
	const queries = keys.map((k) => `${k}:sms(query:$${k},offset:0,limit:3){${fields}}`).join(" ");
	const result = await p.query(
		obj(Object.fromEntries(keys.map((k) => [k, Texts]))),
		`query Recent(${args}){${queries}}`,
		Object.fromEntries(keys.map((k, i) => [k, threadFilter(ids[i], archived)])),
	);
	return keys.flatMap((k, i) => {
		const items = result[k];
		if (items.length > 3 || items.some((m) => m.threadId !== ids[i])) throw new PhoneError("badReply");
		return items;
	});
}
export async function texts(p: Phone, id: string, offset: number, archived: boolean) {
	const data = await p.query(
		obj({ sms: Texts }),
		`query Messages($offset:Int!,$filter:String!){sms(query:$filter,offset:$offset,limit:31){${fields}}}`,
		{ offset, filter: threadFilter(id, archived) },
	);
	if (data.sms.some((m) => m.threadId !== id)) throw new PhoneError("badReply");
	return data.sms.sort((a, b) => Date.parse(b.sentAt) - Date.parse(a.sentAt));
}

export async function sims(p: Phone) {
	return (await p.query(obj({ sims: Sims }), `query Sims {sims {label subscriptionId}}`)).sims;
}
export async function sendSms(p: Phone, input: Outgoing) {
	if (
		!input.number ||
		phoneNumber(input.number) !== input.number ||
		!input.body.trim() ||
		!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(input.requestId)
	)
		throw new PhoneError("badSms");
	// PlainApp persists requestId before dispatch. Never automatically retry a mutation.
	try {
		const { sendSms: receipt } = await p.query(
			obj({ sendSms: obj({ requestId: str(), requiresConfirmation: bool() }) }),
			`mutation SendSms($number:String!,$body:String!,$subscriptionId:Int,$requestId:String!){sendSms(number:$number,body:$body,subscriptionId:$subscriptionId,attachmentPaths:[],requestId:$requestId){requestId requiresConfirmation}}`,
			input,
		);
		if (receipt.requestId !== input.requestId) throw new PhoneError("uncertain");
		return { requiresConfirmation: receipt.requiresConfirmation };
	} catch (e) {
		if (e instanceof PhoneError && ["rejected", "denied", "pinWrong"].includes(e.key)) throw e;
		throw new PhoneError("uncertain");
	}
}
