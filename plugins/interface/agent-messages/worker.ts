import {
	type Context,
	defineFacet,
	type EpochMs,
	type FacetHost,
	type PiRoamPrincipal,
	until,
} from "@earendil-works/pi-roam/v1";
import { admitBySessionAccess, type Tx } from "@earendil-works/pi-roam/v1/worker";
import { type OpenHarness, SessionHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import { SEND, type SentMessage, SentMessages } from "./contract.ts";

// Durable's task for one tool call. Its record keeps the arguments whole; a finished script's result cuts them at 200
// characters. Check this shape when upgrading Pi Roam: a mismatch leaves the preview.
const TOOL_TASK = "pi.tool";
const PAGE = 100;

export default defineFacet((host: FacetHost<PiRoamPrincipal>) => {
	host.serve(
		SentMessages,
		(_params, _principal, _admitted, self) => {
			const harness = self.registry(SessionHarness);
			return {
				find: async ({ call }, ctx) => {
					const open = await until(harness, (value) => value !== undefined, ctx);
					return open === undefined ? null : findSent(open, call, ctx);
				},
			};
		},
		{ admit: admitBySessionAccess(SentMessages) },
	);
});

// Newest first, a page per commit, so a long history never holds up the session's own writes.
async function findSent({ durable }: OpenHarness, call: string, ctx: Context): Promise<SentMessage | null> {
	let cursor: Parameters<Tx["scanTasks"]>[2];
	do {
		const page = await durable.commit(
			(tx) => tx.scanTasks({ kind: TOOL_TASK, order: "descending" }, PAGE, cursor),
			ctx,
		);
		for (const task of page.items) {
			const input = task.input as { call?: { id?: unknown; name?: unknown; arguments?: unknown } } | null;
			if (input?.call?.id !== call) continue;
			// Only sends: this must not become a way to read any other tool's arguments.
			const args = input.call.arguments as { session?: unknown; message?: unknown } | undefined;
			if (input.call.name !== SEND || typeof args?.session !== "string" || typeof args.message !== "string")
				return null;
			return { to: args.session, message: args.message, at: (task.endedAt ?? task.startedAt ?? 0) as EpochMs };
		}
		cursor = page.next;
	} while (cursor !== undefined);
	return null;
}
