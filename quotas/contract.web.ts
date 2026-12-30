// The plugin's API for pages: a provider's quota as a hook. Holding is reading: the server asks the provider's service
// only while some page holds the provider's quota, so a card calls this while it shows, never while it is closed.

import type { ProviderId } from "@earendil-works/pi-roam/v1/providers";
import { type Held, type Hold, useHeld } from "@earendil-works/pi-roam/v1/web";
import { ProviderQuota } from "./contract.ts";

/** What a page reads of a provider's quota: the quota itself (the methods are plain: `held.plain`). */
const READ = ["quota"] as const;

/** A held `ProviderQuota`'s read part: what `useProviderQuota` answers when ready. */
export type ProviderQuotaHeld = Held<typeof ProviderQuota, typeof READ>;

/** Model provider `provider`'s quota while the page holds it (none: no hold): a `Hold` of `ProviderQuota`, its `quota`
 * member read; `undefined` for `provider` holds nothing. Who may hold it is the server's to say (whoever may read the
 * provider); one refused holds `unavailable`. */
export function useProviderQuota(provider: ProviderId | undefined): Hold<typeof ProviderQuota, typeof READ> {
	return useHeld(ProviderQuota, provider === undefined ? undefined : { provider }, READ);
}

/** The quota of a ready hold (`null` while no source knows the provider), `undefined` while it loads, is refused or failed. */
export function quotaOf(hold: Hold<typeof ProviderQuota, typeof READ>): ProviderQuotaHeld["data"]["quota"] | undefined {
	return hold.kind === "ready" ? hold.held.data.quota : undefined;
}
