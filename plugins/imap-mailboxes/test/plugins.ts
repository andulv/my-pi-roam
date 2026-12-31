import { cp, mkdir, mkdtemp, readFile, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TestContext } from "node:test";
import { fileURLToPath } from "node:url";

// Chord expects runtime packages inside each plugin's node_modules but Pi itself outside it.
// Stage a clean production tree with no npm or network access, even with just Mail's dev dependencies installed.
export async function stage(t: TestContext) {
	const dir = await mkdtemp(join(tmpdir(), "pi-mail-"));
	t.after(() => rm(dir, { recursive: true, force: true }));
	const source = fileURLToPath(new URL("../..", import.meta.url));
	const mail = join(dir, "imap-mailboxes"),
		auth = join(dir, "google-auth");
	const host = join(source, "imap-mailboxes", "node_modules", "@earendil-works");
	for (const name of ["imap-mailboxes", "google-auth"]) {
		const plugin = join(source, name),
			dest = join(dir, name);
		await cp(plugin, dest, { recursive: true, filter: (path) => path !== join(plugin, "node_modules") });
		await mkdir(join(dest, "node_modules"));
		await symlink(host, join(dest, "node_modules", "@earendil-works"), "dir");
		if (name === "google-auth") continue;
		const lock = JSON.parse(await readFile(join(plugin, "package-lock.json"), "utf8")) as {
			packages: Record<string, { dev?: boolean; optional?: boolean }>;
		};
		for (const [path, pkg] of Object.entries(lock.packages)) {
			if (!/^node_modules\/(?:@[^/]+\/)?[^/]+$/.test(path) || pkg.dev || pkg.optional) continue;
			await cp(join(plugin, path), join(dest, path), { recursive: true });
		}
	}
	return { mail, auth };
}
