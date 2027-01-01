import type { CardArgs } from "@earendil-works/pi-roam/v1/web/transcript";

// What a send's row can show before (or without) its saved call: whole arguments while its script runs, else what is
// left of the JSON a finished script cut.
export type Preview = { readonly to?: string; readonly message: string };

export function previewOf(args: CardArgs): Preview {
	if (args.kind === "object") {
		const { session, message } = args.value;
		return {
			...(typeof session === "string" ? { to: session } : {}),
			message: typeof message === "string" ? message : "",
		};
	}
	const to = /"session":"([^"\\]+)"/.exec(args.text)?.[1];
	// The JSON string from its opening quote: whole escapes only, up to its end or the cut.
	const raw = /"message":"((?:[^"\\]|\\(?:["\\/bfnrt]|u[\da-fA-F]{4}))*)/.exec(args.text)?.[1] ?? "";
	const ended = args.text.includes(`"message":"${raw}"`);
	const text = JSON.parse(`"${raw}"`) as string;
	return { ...(to === undefined ? {} : { to }), message: ended ? text : `${text.replace(/\.{3}$/, "")}…` };
}
