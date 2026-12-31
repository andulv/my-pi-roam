// Run against both plugins on a temporary Pi. Chord requires the consumer's runtime dependency inside its own
// node_modules, but Pi Roam itself outside it. Copy the installed contracts and link just the test host.
import { spawn } from "node:child_process";
import { cp, mkdir, mkdtemp, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const plugins = fileURLToPath(new URL("../..", import.meta.url));
const folder = await mkdtemp(join(tmpdir(), "catherder-google-drive-"));
try {
	for (const plugin of ["google-drive", "google-auth"]) {
		const source = join(plugins, plugin);
		const copy = join(folder, plugin);
		await cp(source, copy, { recursive: true, filter: (path) => path !== join(source, "node_modules") });
		const modules = join(copy, "node_modules");
		await mkdir(modules);
		await symlink(join(source, "node_modules", "@earendil-works"), join(modules, "@earendil-works"), "dir");
		if (plugin === "google-drive") {
			const auth = "catherder-google-auth";
			await cp(join(source, "node_modules", auth), join(modules, auth), { recursive: true });
		}
	}
	const register = ["--import", "@earendil-works/pi-roam/v1/testing/register"];
	const options = ["--disable-warning=ExperimentalWarning", "--test", "--test-timeout=120000", "--test-force-exit"];
	const child = spawn(process.execPath, [...options, ...register, ...process.argv.slice(2)], {
		cwd: join(folder, "google-drive"),
		stdio: "inherit",
	});
	process.exitCode = await new Promise((resolve) => child.on("close", (code) => resolve(code ?? 1)));
} finally {
	await rm(folder, { recursive: true, force: true });
}
