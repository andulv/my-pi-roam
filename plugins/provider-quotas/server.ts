// The plugin on the server: the quota sources' registry, who may read a provider's quota (`reader.ts`), and
// `ProviderQuota`, which finds the source that knows the provider's kind and reads it, through the kept readings
// (`readings.ts`), only while someone holds it.
//
// A read is one root as the server: the provider's kind (`Things.kindOf`) and login (its `info`, held as
// `ModelProvider`), the first source that matches, then the source's read with the provider's request auth at hand. The
// server's hold of the provider passes no tick, so the caller was checked before (`admitReader`). The object's value
// follows the sources (a source plugin turned on or off answers at once), is asked again every minute while held (the
// kept reading answers until it is stale, so the service is asked as soon as it may be), and `refresh` asks now; a read
// never blocks longer than `READ_MS`.

import {
	BACKGROUND_CONTEXT,
	type Ctx,
	defineFacet,
	type FacetHost,
	orderedEntries,
	PI_WORKSPACE,
	type PiRoamPrincipal,
	type RegistryValue,
	type TableItem,
	withCancel,
} from "@earendil-works/pi-roam/v1";
import { ModelProvider, type ProviderId, type ProviderTypeId } from "@earendil-works/pi-roam/v1/providers";
import { type InterfaceHolder, ServerRuntime, Things, thingAs } from "@earendil-works/pi-roam/v1/server";
import { type ModelProviderType, ModelProviderTypes } from "@earendil-works/pi-roam/v1/server/providers";
import { type QuotaAccount, type QuotaSource, QuotaSources } from "./contract.server.ts";
import { type ProviderAccount, ProviderQuota, type Quota, type QuotaUnavailable } from "./contract.ts";
import { admitReader, serveQuotaReader } from "./reader.ts";
import { RETRY_MS, Readings, Unavailable } from "./readings.ts";
import { sources } from "./sources/index.ts";

/** How long one read of a provider's service may take before it counts as failed. */
const READ_MS = 20_000;

export default defineFacet((host, self) => {
	// The sources in their plugins' order: the first that matches an account answers for it.
	host.serve(QuotaSources, { compose: (table) => orderedEntries(table, (list) => list) });
	serveQuotaReader(host);
	serveProviderQuota(host, new Readings());
	self.contribute(QuotaSources, sources);
});

/** Serves `ProviderQuota` on `host`, its reads kept in `readings`. */
export function serveProviderQuota(host: FacetHost<PiRoamPrincipal>, readings: Readings): void {
	host.serve(
		ProviderQuota,
		({ provider }, _principal, _admitted, self) => {
			const runtime = self.registry(ServerRuntime);
			const types = self.registry(ModelProviderTypes);
			const sources = self.registry(QuotaSources);
			const asProvider = thingAs(self, ModelProvider);
			/** Pushes a new value to the holders: set while the follow is attached, with the last value it pushed. */
			let push: ((now: Answer) => void) | undefined;
			const quotaNow = (list: readonly TableItem<QuotaSource>[], refresh: boolean) =>
				quotaOf(provider, list, readings, runtime.value.host, asProvider, types, refresh);
			self.retryOn(sources);
			const read = self.follow(sources, async (list, observer, context) => {
				const first = await quotaNow(list, false);
				let last = first;
				push = (next) => {
					if (JSON.stringify(next) === JSON.stringify(last)) return;
					last = next;
					observer.advance({ kind: "value", value: next, ops: [["r", next]], retired: false }, context);
				};
				// Asked every minute while held: the kept reading answers until it is stale (five minutes; a failure's,
				// one), and an unchanged answer sends nothing.
				const timer = setInterval(() => {
					void quotaNow(sources.value, false).then(push, () => {});
				}, RETRY_MS);
				return {
					value: first,
					detach: () => {
						clearInterval(timer);
						push = undefined;
					},
				};
			});
			return {
				quota: self.derive([read], ([now]) => now.quota),
				account: self.derive([read], ([now]) => now.account),
				refresh: async () => {
					// Asks the service again whatever was kept; the holders see the answer as any read's.
					if (push === undefined) return null;
					push(await quotaNow(sources.value, true));
					return null;
				},
			};
		},
		{ admit: admitReader },
	);
}

/** A provider's quota with what its login is, as the follow answers and the members are derived from. */
type Answer = { readonly quota: Quota; readonly account: ProviderAccount | null };

/** The pi-ai providers the built-in kinds use, as this object reads the registry: by provider id. */
type ProviderTypes = RegistryValue<ReadonlyMap<ProviderTypeId, TableItem<ModelProviderType>>>;

/**
 * Provider `provider`'s quota: `null` while it is no model provider or no source of `list` knows its kind; else the kept
 * reading of the first source that does, or a new one (`refresh`: a new one whatever was kept). A read runs to its
 * deadline even when its holder lets go (a pointer moving between rows swaps the hold): its answer is kept for the next
 * holder.
 */
async function quotaOf(
	provider: ProviderId,
	list: readonly TableItem<QuotaSource>[],
	readings: Readings,
	host: ServerRuntime["host"],
	asProvider: InterfaceHolder<typeof ModelProvider>,
	types: ProviderTypes,
	refresh: boolean,
): Promise<Answer> {
	const none: Answer = { quota: null, account: null };
	const { context: read, cancel } = withCancel(BACKGROUND_CONTEXT);
	const deadline = setTimeout(() => cancel(new Error("the provider took too long to answer")), READ_MS);
	try {
		return await host.root(async (ctx) => {
			const account = await accountOf(provider, asProvider, ctx);
			if (account === null) return none;
			const login = { providerType: account.providerType, method: account.method };
			const source = list.find(({ value }) => matches(value, account))?.value;
			if (source === undefined) return { quota: null, account: login };
			try {
				return {
					quota: await readings.reading(
						`${provider} ${source.id}`,
						() =>
							source.read({
								account,
								ctx,
								context: read,
								authorize: async () => {
									const ref = await asProvider({ workspace: PI_WORKSPACE, thing: provider }, ctx);
									// The server is granted every member: `authorize` is there.
									return ref.authorize!({}, ctx);
								},
								defaultBaseUrl: () => defaultBaseUrl(types, account),
							}),
						refresh,
					),
					account: login,
				};
			} catch (error) {
				// A source that found the account unreadable (an API key's, a configured provider's): known, not failed.
				if (error instanceof Unavailable) return { quota: error.why as QuotaUnavailable, account: login };
				if (isNeedsModel(error)) return { quota: { why: "configured" } satisfies QuotaUnavailable, account: login };
				throw error;
			}
		}, read);
	} finally {
		clearTimeout(deadline);
	}
}

/** Whether `source` knows `account`; a source that throws knows none. */
function matches(source: QuotaSource, account: QuotaAccount): boolean {
	try {
		return source.matches(account);
	} catch {
		return false;
	}
}

/**
 * Provider `provider` as the sources match it: its pi-ai provider and how it signed in, as its `info` says (held as the
 * server, which sees every thing wherever it lives); `null` when it is no thing, no model provider, or its login can't
 * be read.
 */
async function accountOf(
	provider: ProviderId,
	asProvider: InterfaceHolder<typeof ModelProvider>,
	ctx: Ctx<PiRoamPrincipal>,
): Promise<QuotaAccount | null> {
	const kind = await (await ctx.get(Things, {})).kindOf({ thing: provider }, ctx);
	if (kind === null) return null;
	try {
		const ref = await asProvider({ workspace: PI_WORKSPACE, thing: provider }, ctx);
		const { providerType, method } = ref.info.value;
		return { provider, providerType, method };
	} catch {
		// A thing of a kind that implements no `ModelProvider`, or one removed meanwhile.
		return null;
	}
}

/** The pi-ai provider's own address, where its requests go unless a configuration overrides it; `undefined` when unknown. */
async function defaultBaseUrl(types: ProviderTypes, account: QuotaAccount): Promise<string | undefined> {
	const providerType = account.providerType as ProviderTypeId | undefined;
	if (providerType === undefined) return undefined;
	try {
		const type = types.value.get(providerType)?.value;
		return type === undefined ? undefined : (await type.load()).baseUrl;
	} catch {
		return undefined;
	}
}

/** Whether `error` is the providers plugin's refusal of `authorize({})` for a provider with a configuration. */
function isNeedsModel(error: unknown): boolean {
	return error instanceof Error && error.message.includes("pi.providers.needs-model");
}
