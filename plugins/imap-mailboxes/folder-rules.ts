// Same decisions in drag feedback and server validation. A move changes only
// the parent, never the leaf name. The empty parent is the mailbox root.
export function inside(name: string, parent: string) {
	return name === parent || name.startsWith(`${parent}/`);
}
export function protectedFolder(name: string, trash: string) {
	return (
		!name ||
		/^(inbox|sent( items| mail)?|deleted( items)?|drafts|junk( email)?|trash|archive|outbox)$/i.test(name) ||
		(!!trash && inside(trash, name))
	);
}
export function destination(from: string, parent: string) {
	const leaf = from.slice(from.lastIndexOf("/") + 1);
	return parent ? `${parent}/${leaf}` : leaf;
}
export function moveProblem(from: string, parent: string, trash: string, names: readonly string[]) {
	if (protectedFolder(from, trash)) return "This folder is protected.";
	if (inside(parent, from)) return "A folder cannot contain itself.";
	const to = destination(from, parent);
	if (to === from) return "This folder is already here.";
	if (to.length > 1024) return "The new folder path is too long.";
	if (names.some((n) => inside(n.toLowerCase(), to.toLowerCase())))
		return "A folder with this name already exists here.";
	return "";
}
