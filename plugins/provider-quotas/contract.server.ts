// The plugin's API for other plugins' server code (`@earendil-works/pi-roam/v1/server/quotas` for a built-in; here
// through npm): the registry a source contributes to (`QuotaSources`) and what a source is handed. A source knows one
// pi-ai provider's quotas (Codex's windows, Claude's limits, OpenRouter's credit) and reads them from the provider's
// service; this plugin decides who may read a provider, when to read and how long to keep a reading.
//
// A source never sees a credential it wasn't handed: it gets the provider's request auth through `authorize`, which this
// plugin holds as the server, and must keep every key and token out of what it answers and out of every error.

import type { Context, Ctx, PiRoamPrincipal, TableItem } from "@earendil-works/pi-roam/v1";
import type { ProviderId, ProviderTypeId, RequestAuth, SignInMethod } from "@earendil-works/pi-roam/v1/providers";
import type {
	PeakPricing,
	QuotaCredits,
	QuotaPlan,
	QuotaResets,
	QuotaSpend,
	QuotaUnavailable,
	QuotaWindow,
} from "./contract.ts";
import { quotasPlugin } from "./plugin.ts";

/**
 * A model provider as a source tells whether it knows its account: the provider (its thing's id), its pi-ai provider
 * (`providerType`: "openai-codex", "anthropic", "openrouter"; `undefined` while its login can't be read) and how it
 * signed in (`method`; `undefined` alike).
 */
export type QuotaAccount = {
	readonly provider: ProviderId;
	readonly providerType: ProviderTypeId | undefined;
	readonly method: SignInMethod | undefined;
};

/** What a source read of an account: its windows, credits, banked resets, spend, plan and peak pricing, each absent (`null`) when the account has none. The core checks it against the contract's bounds before a page sees it. */
export type QuotaReadingRead = {
	readonly windows: readonly QuotaWindow[];
	readonly credits: QuotaCredits | null;
	readonly resets: QuotaResets | null;
	readonly spend: QuotaSpend | null;
	readonly plan: QuotaPlan | null;
	readonly peakPricing: PeakPricing | null;
};

/** What a source answers: a reading, or that this account's quota can't be read and why (`QuotaUnavailable`). */
export type QuotaRead =
	| ({ readonly kind: "reading" } & QuotaReadingRead)
	| { readonly kind: "unavailable"; readonly why: QuotaUnavailable };

/**
 * What a source reads with: the account, a root's call scope as the server (`ctx`, which bypasses ticks: this plugin
 * checked the caller already), the read's abort (`context`, under a deadline), the provider's request auth
 * (`authorize`: `ModelProvider.authorize({})` held as the server, its key fresh; refused with `pi.providers.needs-model`
 * for a provider with a configuration, which answers only for a model's definition, and `pi.providers.stale` for one
 * whose sign-in doesn't work), and the pi-ai provider's own address (`defaultBaseUrl`: where its requests go unless a
 * configuration overrides it; `undefined` for a provider pi-ai doesn't know).
 */
export type QuotaReadContext = {
	readonly account: QuotaAccount;
	readonly ctx: Ctx<PiRoamPrincipal>;
	readonly context: Context;
	authorize(): Promise<RequestAuth>;
	defaultBaseUrl(): Promise<string | undefined>;
};

/**
 * One pi-ai provider's quotas: an id (for logs and the cache), whether it knows `account`, and reading it. A read that
 * fails throws an `Error` whose message people may see (this plugin keeps the last good reading beside it); it never
 * puts a key or a token into one. A read that finds nothing wrong but nothing to ask (an API key's account, a provider
 * Pi's sign-in can't speak for) answers `unavailable` rather than throwing.
 */
export type QuotaSource = {
	readonly id: string;
	matches(account: QuotaAccount): boolean;
	read(read: QuotaReadContext): Promise<QuotaRead>;
};

/**
 * The quota sources, in the order of their plugins' names: the first that matches an account answers for it.
 * Contributor: this plugin's own sources (`sources/`), and any plugin that knows a provider this one doesn't (a
 * provider plugin of its own, with its quotas). Consumer: this plugin's `ProviderQuota`.
 */
export const QuotaSources = quotasPlugin.registry<readonly QuotaSource[], readonly TableItem<QuotaSource>[]>(
	"sources",
	{
		version: 1,
	},
);
