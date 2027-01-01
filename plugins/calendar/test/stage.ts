import { cp, mkdir, mkdtemp, readFile, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TestContext } from "node:test";
import { fileURLToPath } from "node:url";
// Exercise the real registries across bundles. Chord requires production packages inside each plugin.
export async function stage(t: TestContext) {
	const dir = await mkdtemp(join(tmpdir(), "pi-calendar-"));
	t.after(() => rm(dir, { recursive: true, force: true }));
	const source = fileURLToPath(new URL("../..", import.meta.url));
	const root = join(source, "calendar");
	const lock = JSON.parse(await readFile(join(root, "package-lock.json"), "utf8")) as {
		packages: Record<string, { dev?: boolean; optional?: boolean }>;
	};
	const plugins = ["google-auth", "imap-mailboxes", "calendar"];
	for (const name of plugins) {
		const plugin = join(source, name),
			dest = join(dir, name);
		await cp(plugin, dest, { recursive: true, filter: (path) => path !== join(plugin, "node_modules") });
		await mkdir(join(dest, "node_modules"));
		await symlink(
			join(root, "node_modules", "@earendil-works"),
			join(dest, "node_modules", "@earendil-works"),
			"dir",
		);
		if (name === "google-auth") continue;
		for (const [path, pkg] of Object.entries(lock.packages)) {
			if (!/^node_modules\/(?:@[^/]+\/)?[^/]+$/.test(path) || pkg.dev || pkg.optional) continue;
			await cp(join(root, path), join(dest, path), { recursive: true });
		}
	}
	return plugins.map((name) => join(dir, name));
}
