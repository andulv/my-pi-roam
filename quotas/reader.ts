// Who may read a provider's quota: whoever may read the provider itself (`ModelProvider`'s Read: a person let in on it
// with Viewer at least). `ProviderQuota` is hosted on the server and reads as the server, which no tick binds, so its
// admission asks this itself: where the provider lives (`ThingPlace`, held as the server) and what that workspace gives
// the caller now (`Gives`), followed live, so a role taken away while a card is open ends the hold at once.
//
// Only the workspace the provider lives in counts, not one it is linked into: a reader names no workspace, and a
// provider is let in on from where it lives (Settings makes it at Pi or in a workspace, and the workspaces below see it
// from there). Someone let in only through a link is refused, which errs on the side of showing nothing.

import {
	type Admission,
	type AdmitSelf,
	allow,
	bool,
	type CallerKey,
	constant,
	deny,
	type FacetHost,
	type PiRoamPrincipal,
	type RefState,
	str,
	ThingPlace,
	untilAborted,
	type Watchable,
	type WorkspaceId,
	withCancel,
} from "@earendil-works/pi-roam/v1";
import { ProviderId } from "@earendil-works/pi-roam/v1/providers";
import { callerKey, Gives, ServerRuntime } from "@earendil-works/pi-roam/v1/server";
import { quotasPlugin } from "./plugin.ts";

/** Whether caller `callerKey` reads model provider `provider` now, followed live. */
export const QuotaReader = quotasPlugin.local("quota-reader", {
	version: 1,
	params: { provider: ProviderId, callerKey: str<CallerKey>() },
	members: { reads: bool() },
});

/** Where a provider lives: its workspace, or `null` while it is nowhere (removed, its workspace archived, no such thing). */
type Home = WorkspaceId | null;

/** What a workspace gives one caller, by thing (`Gives`' answers, the part read here). */
type Answers = Readonly<Record<string, { readonly ticks: readonly string[] }>>;

/** Serves `QuotaReader` on `host`. */
export function serveQuotaReader(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(QuotaReader, ({ provider, callerKey }, self) => {
		const runtime = self.registry(ServerRuntime);
		// `undefined` until the provider's workspace first answers: the follow below waits for it.
		const home = self.writable<Home | undefined>(undefined);
		self.open(
			async (context) => {
				const lives = runtime.value.host.hold(ThingPlace, { thing: provider }, context);
				try {
					const watch = await lives.state.watch(context);
					// The hold's own state, live or denied: loading and waiting change nothing.
					const seen = (state: RefState) => {
						if (state.kind === "live") home.set(lives.workspace.value);
						else if (state.kind === "failed" && state.cause.kind === "denied") home.set(null);
					};
					seen(watch.value);
					watch.start(async (call) => {
						if (call.kind === "value") seen(call.value);
					});
					// A provider moved to another workspace stays live: its `workspace` member says where.
					void lives.workspace.watch(context).then(
						(moves) =>
							moves.start(async (call) => {
								if (call.kind === "value" && lives.state.value.kind === "live") home.set(call.value);
							}),
						() => {},
					);
					return lives;
				} catch (error) {
					// Given up before its first answer: the close below never gets the hold.
					lives.release();
					throw error;
				}
			},
			(lives) => lives.release(),
		);
		const reads = self.follow(home, async (workspace, observer, context) => {
			if (workspace === null) return { value: false, detach: () => {} };
			const { context: lifetime, cancel } = withCancel(context);
			try {
				const answers = await givenAt(runtime.value.host, workspace, callerKey, lifetime);
				const watch = await answers.watch(lifetime);
				let now = readsIn(watch.value, provider);
				watch.start(async (call) => {
					if (call.kind !== "value") return;
					const next = readsIn(call.value, provider);
					if (next === now) return;
					now = next;
					observer.advance({ kind: "value", value: next, ops: [["r", next]], retired: false }, context);
				});
				return { value: now, detach: cancel };
			} catch (error) {
				cancel();
				throw error;
			}
		});
		return { reads };
	});
}

/** What `workspace` gives `callerKey`, held as the server for as long as `lifetime` lasts. */
async function givenAt(
	host: ServerRuntime["host"],
	workspace: WorkspaceId,
	callerKey: CallerKey,
	lifetime: Parameters<typeof untilAborted>[0],
): Promise<Watchable<Answers>> {
	const held = Promise.withResolvers<Watchable<Answers>>();
	const root = host.root(async (ctx) => {
		held.resolve((await ctx.get(Gives, { workspace, callerKey })).answers);
		await untilAborted(lifetime);
	}, lifetime);
	root.catch((error: unknown) => held.reject(error));
	return held.promise;
}

/** Whether `answers` give Read on `provider` (an answer's ticks hold the ticks its ticks give: Manage gives Read). */
function readsIn(answers: Answers, provider: ProviderId): boolean {
	// Own keys only: a thing's id is no key of the object's prototype.
	return Object.hasOwn(answers, provider) && answers[provider]?.ticks.includes("read") === true;
}

const READER: Admission<Record<string, never>> = allow({});
const NOT_A_READER: Admission<never> = deny("quotas: you may not read this model provider");

/**
 * `ProviderQuota`'s admission: a person or an agent who reads the provider (`QuotaReader`); the server's own code too.
 */
export function admitReader(
	{ provider }: { readonly provider: ProviderId },
	principal: PiRoamPrincipal,
	self: AdmitSelf,
): Watchable<Admission<Record<string, never>>> {
	if (principal.kind === "server") return constant(READER);
	const reader = self.get(QuotaReader, { provider, callerKey: callerKey(principal) });
	return self.derive([reader.reads], ([reads]) => (reads ? READER : NOT_A_READER));
}
