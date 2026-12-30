// Runs the tests given (`*.test.ts`, `*.test.tsx`) from a copy of the plugin whose `node_modules` is a link. In place,
// Chord's build takes Pi Roam's own files under `node_modules` for the plugin's and refuses them; on a Pi they lie
// outside it, as they do for the copy.
import { spawn } from "node:child_process";
import { cp, mkdtemp, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const folder = await mkdtemp(join(tmpdir(), "catherder-google-drive-"));
try {
	await cp(root, folder, { recursive: true, filter: (path) => !path.slice(root.length).startsWith("node_modules") });
	await symlink(join(root, "node_modules"), join(folder, "node_modules"), "dir");
	const register = ["--import", "@earendil-works/pi-roam/v1/testing/register"];
	const options = ["--disable-warning=ExperimentalWarning", "--test", "--test-timeout=120000", "--test-force-exit"];
	const child = spawn(process.execPath, [...options, ...register, ...process.argv.slice(2)], {
		cwd: folder,
		stdio: "inherit",
	});
	process.exitCode = await new Promise((resolve) => child.on("close", (code) => resolve(code ?? 1)));
} finally {
	await rm(folder, { recursive: true, force: true });
}
