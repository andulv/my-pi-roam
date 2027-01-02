export const guid = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i;

// The grouped code can contain non-breaking spaces when copied from Google.
export function googleAppPassword(input: string) {
	const normalized = input.replace(/[ \u00a0\u202f]/g, "");
	return /^[a-zA-Z]{16}$/.test(normalized) ? normalized : "";
}
