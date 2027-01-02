export const guid = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i;
export function secretProblem(value: string) {
	if (value.length > 1024) return "This is too long for a Microsoft secret. Copy only the Value.";
	if (!value || /\s/.test(value)) return "Paste the full secret Value without spaces or line breaks.";
	if (guid.test(value)) return "This looks like a Secret ID. Paste the secret Value instead.";
	if (/[•…*]{3,}|…|\.{3}/.test(value))
		return "This looks like a masked secret. Paste the full Value. If it is no longer visible, create a new secret in Entra.";
	return "";
}
