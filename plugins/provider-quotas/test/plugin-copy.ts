// The plugin as a test server builds it: a copy in a temporary folder, its `node_modules` a link to the real one. Chord's
// plugin build classifies a reached file by the first of: the plugin's own folder, its root, a linked repository, or the
// app's published API files; a `node_modules` folder inside the plugin's own folder comes first and makes the providers
// contract (reached through it) look "outside the plugin's root", where the running Pi's build reaches the same file
// outside the plugin. The copy's link puts the real path outside the copy, as on a Pi.

import { cp, mkdtemp, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** A copy of `root` (its sources, not its tests or dependencies) in a temporary folder, with `node_modules` linked. */
export async function pluginCopy(rootWithSlash: string): Promise<{ folder: string; remove(): Promise<void> }> {
	// A URL's path ends in a slash; the comparisons below want none.
	const root = rootWithSlash.replace(/\/$/, "");
	const folder = await mkdtemp(join(tmpdir(), "catherder-provider-quotas-"));
	try {
		await cp(root, folder, {
			recursive: true,
			filter: (source) => {
				const relative = source.slice(root.length + 1);
				return (
					relative === "" ||
					(!relative.startsWith("node_modules") && !relative.startsWith("test") && !relative.startsWith("."))
				);
			},
		});
		await symlink(join(root, "node_modules"), join(folder, "node_modules"), "dir");
	} catch (error) {
		await rm(folder, { recursive: true, force: true });
		throw error;
	}
	return { folder, remove: () => rm(folder, { recursive: true, force: true }) };
}
