import { arr, bool, invalid, map, num, obj, opt, participant, str, union } from "@earendil-works/pi-roam/v1";
import { toolSwitches } from "@earendil-works/pi-roam/v1/harness";
import { checkReply } from "./answers.ts";
import { openui } from "./plugin.ts";
import { compile, MAX_SOURCE } from "./program.ts";
export const ASK = "ask_user_question";
export const SHOW = "show_openui";
export const names = [ASK, SHOW] as const;
export const Kind = openui.thing("tools", toolSwitches(names, "OpenUI"));
export const source = str({ min: 1, max: MAX_SOURCE });
export const Answer = obj({
	cancelled: bool(),
	values: map(union([str({ max: 2000 }), arr(str({ max: 2000 })), num(), bool()])),
	action: opt(str({ max: 300 })),
	comment: opt(str({ max: 2000 })),
});
export const Questions = openui.request("questions", {
	version: 1,
	input: obj({ ui: source, title: str({ max: 300 }) }),
	answer: Answer,
	raisedBy: "agents",
	workerRaise: true,
	answeredBy: { atLeast: participant },
	notice: false,
	title: "OpenUI",
	describe: (input) => input.title,
	validateAnswer: ({ ui }, reply) => {
		try {
			checkReply(compile(ui, true), reply);
		} catch (error) {
			throw invalid("args", String(error));
		}
	},
});
