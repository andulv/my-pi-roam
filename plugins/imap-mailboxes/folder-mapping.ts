type Mapping = { drafts?: string; trash?: string };

// ImapFlow's specialUse can be a name guess and breaks ties itself. Use the actual LIST flags.
// An empty string records conflicting claims: unlike a missing flag, don't fall back to a guess.
export function listedFolders(entries: Map<string, { flags: Set<string> }>): Mapping {
	const found: Mapping = {};
	for (const [name, entry] of entries) {
		const flags = new Set([...entry.flags].map((flag) => flag.toLowerCase()));
		if (flags.has("\\noselect") || flags.has("\\nonexistent")) continue;
		if (flags.has("\\drafts")) found.drafts = found.drafts === undefined ? name : "";
		if (flags.has("\\trash")) found.trash = found.trash === undefined ? name : "";
	}
	return found;
}

const draftName =
	/^(drafts?|kladd(er|ar)?|utkast|entwürfe|brouillons|borradores|bozze|rascunhos|concepten|luonnokset|wersje robocze|черновики|下書き|草稿|임시보관함)$/iu;
const trashName =
	/^(trash|bin|deleted( items| messages)?|papirkurv|papirkorg|slettede elementer|papperskorg(en)?|borttagna objekt|papierkorb|gelöschte elemente|corbeille|éléments supprimés|papelera|elementos eliminados|cestino|lixeira|prullenbak|roskakori|kosz|корзина|ゴミ箱|垃圾箱|已删除邮件|휴지통)$/iu;

// Even a flagged path must be a single literal mbsync mailbox, never Inbox or a pattern.
function safe(name: string) {
	return (
		!/^inbox$|^[a-z]:\//i.test(name) &&
		!/["\\*%\p{Cc}]/u.test(name) &&
		name.split("/").every((part) => part.trim() && !part.startsWith(".") && !["cur", "new", "tmp"].includes(part))
	);
}

export function detectFolders(names: string[], special: Mapping): Mapping {
	function match(flagged: string | undefined, other: string | undefined, pattern: RegExp) {
		if (flagged === "") return;
		if (flagged && names.includes(flagged)) return flagged !== other && safe(flagged) ? flagged : undefined;
		// Only guess at the root or directly under a standard provider namespace.
		const matches = names.filter(
			(name) => name !== other && pattern.test(name.replace(/^(inbox|\[gmail\]|\[google ?mail\])\//i, "")),
		);
		return matches.length === 1 ? matches[0] : undefined;
	}
	const drafts = match(special.drafts, special.trash, draftName);
	const trash = match(special.trash, special.drafts, trashName);
	return { ...(drafts && { drafts }), ...(trash && { trash }) };
}
