import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { access, readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import type { Config, State } from "./contract.ts";

// Official 1.13.1 linux_amd64 release and the pinned server image contain identical executables.
const sha256 = "d20e1b205a461203fb24e3822beff6d04d0a6a493276fda139401ef02c81e360";
const launcher = "/usr/bin/setpriv";
export async function executable() {
	for (const file of ["/usr/local/bin/chisel", join(homedir(), ".local/bin/chisel")]) {
		try {
			await access(launcher, 1);
			await access(file, 1);
			if (
				createHash("sha256")
					.update(await readFile(file))
					.digest("hex") === sha256
			)
				return file;
			return; // Never fall back from an unexpected build.
		} catch (err) {
			if ((err as NodeJS.ErrnoException).code !== "ENOENT") return;
		}
	}
}
export function parse(code: string) {
	const match = /^([A-Za-z0-9+/]{43}=):(pi-[a-z0-9-]{1,32}:[A-Za-z0-9_-]{43})$/.exec(code);
	if (match) return { pin: match[1], auth: match[2] };
}
// Loopback-only TCP listener and destination. No shell, user flags or secret arguments.
export function start(
	file: string,
	{ server, forwards }: Config,
	code: string,
	signal: AbortSignal,
	report: (status: State) => void,
) {
	const pairing = parse(code);
	if (!pairing || signal.aborted) throw new Error("Invalid or cancelled pairing");
	const child = spawn(
		launcher,
		[
			"--pdeathsig",
			"SIGKILL",
			"--",
			file,
			"client",
			"--fingerprint",
			pairing.pin,
			"--keepalive",
			"25s",
			"--max-retry-interval",
			"30s",
			server,
			...forwards.map(({ local, remote }) => `127.0.0.1:${local}:127.0.0.1:${remote}`),
		],
		{ env: { AUTH: pairing.auth }, stdio: ["ignore", "ignore", "pipe"] },
	);
	// Only publish recognized states. Never forward raw output, command errors or child options.
	let denied = false;
	const stop = () => {
		child.kill("SIGKILL");
	};
	signal.addEventListener("abort", stop, { once: true });
	const done = new Promise<void>((resolve) => {
		child.on("error", () => {});
		child.once("close", () => {
			signal.removeEventListener("abort", stop);
			if (!signal.aborted) report(denied ? "denied" : "failed");
			resolve();
		});
	});
	createInterface({ input: child.stderr }).on("line", (line) => {
		if (signal.aborted || denied) return;
		if (/Authentication failed|Invalid fingerprint|access to .* denied/.test(line)) {
			denied = true;
			stop();
		} else if (line.includes("Connected (Latency ")) report("online");
		else if (/Disconnected|Retrying in |Connection error:/.test(line)) report("retry");
	});
	return { done };
}
