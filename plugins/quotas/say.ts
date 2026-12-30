// The plugin's translator as one hook: `t` of `useMessages(messages)`, in the host's language. A helper that words
// something takes `Say`, so every text comes from the catalog.

import { useMessages } from "@earendil-works/pi-roam/v1/web";
import { messages } from "./messages.ts";

/** The plugin's texts in the host's language. */
export function useSay() {
	return useMessages(messages).t;
}

/** The plugin's translator, for a helper that words something. */
export type Say = ReturnType<typeof useSay>;
