// OpenCode Go quotas: the rolling five-hour, weekly and monthly limits, as OpenCode's usage endpoint tells them with the
// Go API key Pi's `opencode-go` provider holds.
//
//   GET https://opencode.ai/zen/go/v1/usage
//     usage.rolling | weekly | monthly   -> five_hours | week | month
//       percent                          -> used (0 to 100)
//       resetsAt                         -> resetsAt (ISO)
//       status "rate-limited"            -> limited
//
// A meter without a numeric percent is left out rather than read as zero. A key without a Go subscription is refused
// with 403 and told so. OpenCode asks clients not to sign as a generic HTTP library, so the request names itself.

import type { QuotaRead, QuotaReadContext, QuotaSource } from "../contract.server.ts";
import type { QuotaWindow } from "../contract.ts";
import { clampPercent, failureWords, fetchJson, numberField, record, timeField } from "./http.ts";

const USAGE_URL = "https://opencode.ai/zen/go/v1/usage";

/** The source: every `opencode-go` account. */
export function openCodeGoSource(fetch: typeof globalThis.fetch = globalThis.fetch): QuotaSource {
	return {
		id: "opencode-go",
		matches: (account) => account.providerType === "opencode-go",
		read: (read) => readOpenCodeGo(read, fetch),
	};
}

/** The meters in display order, each with the period it is. */
const METERS: readonly [string, QuotaWindow["period"], string][] = [
	["rolling", "five_hours", "5-hour limit"],
	["weekly", "week", "Weekly limit"],
	["monthly", "month", "Monthly limit"],
];

/** Reads an OpenCode Go key's meters. */
export async function readOpenCodeGo(read: QuotaReadContext, fetch: typeof globalThis.fetch): Promise<QuotaRead> {
	const { auth } = await read.authorize();
	const key = auth.apiKey;
	if (key === undefined || key === "") throw new Error("OpenCode Go: the account gave no key to read its usage");
	try {
		const body = await fetchJson(
			fetch,
			USAGE_URL,
			{ Authorization: `Bearer ${key}`, Accept: "application/json", "User-Agent": "pi-roam-quotas/0.1" },
			read.context,
		);
		return {
			kind: "reading",
			windows: openCodeGoWindows(body),
			credits: null,
			resets: null,
			spend: null,
			plan: null,
			peakPricing: null,
		};
	} catch (error) {
		throw new Error(`OpenCode Go: ${failureWords(error, refused)}`);
	}
}

/** OpenCode's refusal in words people may read. */
function refused(status: number): string {
	if (status === 401) return "OpenCode refused the key: sign in to the OpenCode Go provider again";
	if (status === 403) return "this OpenCode key has no Go subscription";
	if (status === 429) return "OpenCode asked to wait before reading the usage again";
	return `OpenCode answered ${status} for the usage`;
}

/** The meters of a usage answer, each once; one without a numeric percent is left out. */
export function openCodeGoWindows(body: unknown): QuotaWindow[] {
	const usage = record(record(body)?.usage);
	if (usage === undefined) return [];
	return METERS.flatMap(([meter, period, label]): QuotaWindow[] => {
		const window = record(usage[meter]);
		const percent = numberField(window, "percent");
		if (window === undefined || percent === undefined) return [];
		return [
			{
				label,
				period,
				used: clampPercent(percent) / 100,
				resetsAt: timeField(window.resetsAt) ?? null,
				...(window.status === "rate-limited" ? { limited: true } : {}),
			},
		];
	});
}
