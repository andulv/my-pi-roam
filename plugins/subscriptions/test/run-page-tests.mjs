// Runs the component tests (`*.test.tsx`) from a copy of the plugin, its `node_modules` a link to the real one. A
// component test's server builds the plugin from its own folder, and Chord's build classifies a reached file by the
// first of: the plugin's own folder, its root, a linked repository, or the app's published API files; a `node_modules`
// folder inside the plugin's folder comes first and makes the providers contract (reached through it) look "outside the
// plugin's root", where the running Pi's build reaches the same file outside the plugin. In the copy the real path is
// outside it, as on a Pi. (`plugin-copy.ts` does the same for the server tests, which name their plugins.)

import { spawn } from "node:child_process";
import { cp, mkdtemp, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const folder = await mkdtemp(join(tmpdir(), "catherder-provider-quotas-page-"));
try {
	await cp(root, folder, {
		recursive: true,
		filter: (source) => {
			const relative = source.slice(root.length + 1);
			return relative === "" || (!relative.startsWith("node_modules") && !relative.startsWith("."));
		},
	});
	await symlink(join(root, "node_modules"), join(folder, "node_modules"), "dir");
	const child = spawn(
		process.execPath,
		[
			"--disable-warning=ExperimentalWarning",
			"--import",
			"@earendil-works/pi-roam/v1/testing/register",
			"--test",
			"--test-timeout=120000",
			"--test-force-exit",
			"test/*.test.tsx",
		],
		{ cwd: folder, stdio: "inherit" },
	);
	const code = await new Promise((resolve) => child.on("close", resolve));
	process.exitCode = code ?? 1;
} finally {
	await rm(folder, { recursive: true, force: true });
}
