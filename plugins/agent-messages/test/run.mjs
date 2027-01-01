// The test host must lie outside the plugin's folder: run from a copy that links to its packages.
import { spawn } from "node:child_process";
import { cp, mkdtemp, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const source = fileURLToPath(new URL("..", import.meta.url));
const root = await mkdtemp(join(tmpdir(), "catherder-"));
// The folder's name decides which card wins, so the copy keeps it.
const copy = join(root, "agent-messages");
try {
	await cp(source, copy, { recursive: true, filter: (path) => path !== join(source, "node_modules") });
	await symlink(join(source, "node_modules"), join(copy, "node_modules"), "dir");
	const child = spawn(
		process.execPath,
		[
			"--import",
			"@earendil-works/pi-roam/v1/testing/register",
			"--test",
			"--test-timeout=120000",
			"--test-force-exit",
			...process.argv.slice(2),
		],
		{ cwd: copy, stdio: "inherit" },
	);
	process.exitCode = await new Promise((resolve) => child.on("close", (code) => resolve(code ?? 1)));
} finally {
	await rm(root, { recursive: true, force: true });
}
