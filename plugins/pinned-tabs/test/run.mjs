// The test host builds the plugin as a Pi does, which refuses Pi Roam found inside the plugin's own folder: the tests
// run in a copy that only links to it.
import { spawn } from "node:child_process";
import { cp, mkdir, mkdtemp, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const source = fileURLToPath(new URL("..", import.meta.url));
const copy = await mkdtemp(join(tmpdir(), "catherder-pinned-tabs-"));
try {
	await cp(source, copy, { recursive: true, filter: (path) => path !== join(source, "node_modules") });
	await mkdir(join(copy, "node_modules"));
	await symlink(join(source, "node_modules/@earendil-works"), join(copy, "node_modules/@earendil-works"), "dir");
	const child = spawn(
		process.execPath,
		[
			"--disable-warning=ExperimentalWarning",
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
	await rm(copy, { recursive: true, force: true });
}
