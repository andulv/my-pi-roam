// Chord needs runtime packages inside the plugin but its test host outside.
import { spawn } from "node:child_process";
import { cp, mkdir, mkdtemp, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const source = fileURLToPath(new URL("..", import.meta.url));
const copy = await mkdtemp(join(tmpdir(), "catherder-openui-"));
try {
	await cp(source, copy, { recursive: true, filter: (path) => path !== join(source, "node_modules") });
	const modules = join(copy, "node_modules");
	await mkdir(modules);
	await symlink(join(source, "node_modules/@earendil-works"), join(modules, "@earendil-works"), "dir");
	for (const name of ["@openuidev/lang-core", "zod"])
		await cp(join(source, "node_modules", name), join(modules, name), { recursive: true });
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
	await rm(copy, { recursive: true, force: true });
}
