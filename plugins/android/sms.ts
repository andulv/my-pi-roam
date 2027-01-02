import { bool, obj, str } from "@earendil-works/pi-roam/v1";
import { phoneNumber } from "./connection.ts";
import { Conversations, type Outgoing, Sims, type SmsBox, SmsPage, Texts } from "./contract.ts";
import { type Phone, PhoneError } from "./plainapp.ts";

const fields = "id address threadId body sentAt type isMms";
export async function conversations(p: Phone, offset: number, archived: boolean) {
	const list = archived ? "archivedSmsConversations" : "smsConversations";
	const data = await p.query(
		obj({ items: Conversations }),
		`query Conversations($offset:Int!){items:${list}(query:"",offset:$offset,limit:31){id address addresses snippet lastMessageAt messageCount read}}`,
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
export async function texts(p: Phone, id: string, offset: number, archived: boolean) {
	if (!/^\d+$/.test(id)) throw new PhoneError("badReply");
	const data = await p.query(
		obj({ sms: Texts }),
		`query Messages($offset:Int!,$filter:String!){sms(query:$filter,offset:$offset,limit:30){${fields}}}`,
		{ offset, filter: `thread_id:${id}${archived ? " archived:1" : ""}` },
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
