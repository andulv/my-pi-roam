import { cp, mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

// The plugin's own folder: its shared modules and tests are inside it.
const pluginRoot = fileURLToPath(new URL("../", import.meta.url));

/**
 * A catalog-shaped test source with one plugin: a copy of this plugin (its sources and shared modules, not its tests or
 * dependencies) in `root/plugins/<slug>`, and a `package.json` naming it. Chord's plugin build classifies a reached file
 * by the plugin's own folder before the app's published API files, so a `node_modules` folder inside the plugin's own
 * folder makes the providers contract read as "outside the plugin's root"; the copy has none, and the app's API is
 * external to a facet anyway (the host resolves it).
 */
export async function stagePlugin(root: string, slug: string): Promise<string> {
	const pluginDir = join(root, "plugins", slug);
	await mkdir(join(root, "plugins"), { recursive: true });
	await Promise.all([
		cp(pluginRoot, pluginDir, {
			recursive: true,
			filter: (path) => {
				const relative = path.slice(pluginRoot.length);
				const first = relative.split(/[\\/]/).filter(Boolean)[0] ?? "";
				return first !== "node_modules" && first !== "test" && !first.startsWith(".");
			},
		}),
		writeFile(
			join(root, "package.json"),
			JSON.stringify({
				private: true,
				type: "module",
				workspaces: ["plugins/*"],
				chord: { plugins: ["plugins/*"] },
			}),
		),
	]);
	return pluginDir;
}
