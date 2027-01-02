import {
	agentTool,
	EpochMs,
	method,
	nul,
	obj,
	Session,
	SessionId,
	type Static,
	str,
	union,
} from "@earendil-works/pi-roam/v1";
import { agentMessages } from "./plugin.ts";

// A built-in tool's name, not its contract: nothing here depends on that plugin being on.
export const SEND = agentTool("pi.agent-to-agent.messages", "send");

// One agent's message to another session, as its saved tool call has it.
export const SentMessage = obj({ to: str(), message: str(), at: EpochMs });
export type SentMessage = Static<typeof SentMessage>;

// Read only, for anyone who may read the sending session's chat.
export const SentMessages = agentMessages.remote("sent-messages", {
	version: 1,
	params: { session: SessionId },
	hostAddress: ({ session }) => Session({ session }),
	admission: obj({}),
	methods: { find: method(obj({ call: str({ min: 1, max: 1_000 }) }), union([SentMessage, nul()])) },
	ticks: { read: { gives: ["find"] } },
});
