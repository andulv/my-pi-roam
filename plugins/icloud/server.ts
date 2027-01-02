import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { rm } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { constant, contribute, defineFacet, type PiRoamPrincipal } from "@earendil-works/pi-roam/v1";
import { Http, ServerRuntime, thingServer } from "@earendil-works/pi-roam/v1/server";
import { SignIns } from "@earendil-works/pi-roam/v1/server/sign-in";
import { Account, Media } from "./contract.ts";
import { cloud } from "./plugin.ts";

type Worker = ReturnType<typeof start>;
// Signed Apple links never leave this host. Use independent cookie-free connections
// for thumbnails so slow image transfers do not occupy the account worker.
async function thumbnail(worker: Worker, key?: string) {
	const r = JSON.parse(await worker.ask({ op: "poster", key }));
	if (!r.url) return JSON.stringify(r);
	try {
		const url = new URL(r.url);
		if (url.protocol === "https:" && /\.(icloud-content|icloud|apple)\.com$/.test(url.hostname)) {
			const response = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(8500) });
			if (
				response.ok &&
				response.headers.get("content-type")?.startsWith("image/") &&
				Number(response.headers.get("content-length") || Infinity) < 512000
			) {
				return JSON.stringify({ data: Buffer.from(await response.arrayBuffer()).toString("base64") });
			}
			await response.body?.cancel();
		}
	} catch {}
	return worker.ask({ op: "thumb", key });
}
const base = join(homedir(), ".local/share/catherder-icloud");
function start(path: string, done: () => void) {
	const child = spawn(join(base, "bin/python"), ["-I", "-u", join(base, "bridge.py"), path], {
		stdio: ["pipe", "pipe", "ignore"],
	});
	const lines = createInterface({ input: child.stdout });
	const pending: Array<(line: string) => void> = [];
	let timer: ReturnType<typeof setTimeout>;
	const arm = () => {
		clearTimeout(timer);
		timer = setTimeout(() => child.kill("SIGKILL"), pending.length ? 120000 : 1800000);
	};
	child.stdin.on("error", () => child.kill());
	child.on("error", () => child.kill());
	lines.on("line", (line) => {
		pending.shift()?.(line);
		arm();
	});
	child.once("close", () => {
		clearTimeout(timer);
		done();
		for (const resolve of pending)
			resolve(JSON.stringify({ error: "iCloud helper stopped. Reopen iCloud to retry." }));
	});
	return {
		stop: () => child.kill("SIGKILL"),
		ask: (q: object) =>
			new Promise<string>((resolve) => {
				pending.push(resolve);
				arm();
				child.stdin.write(`${JSON.stringify(q)}\n`);
			}),
	};
}
export default defineFacet((host) => {
	let root = "";
	const tickets = new Map<string, { person: string; worker: Worker; keys: readonly string[]; video: boolean }>();
	const workers = new Map<string, ReturnType<typeof start>>();
	contribute(host, cloud.id("helper"), (self) => {
		self.contribute(Http, {
			routes: {
				[`GET ${Media}/:id`]: {
					handler: async (request, ctx) => {
						const id = request.params.id || "";
						const t = tickets.get(id);
						const who = ctx.principal as PiRoamPrincipal | undefined;
						if (!t || who?.kind !== "person" || who.person !== t.person) return { kind: "error", status: 403 };
						tickets.delete(id);
						const { worker, keys, video } = t;
						const start = JSON.parse(await worker.ask({ op: "stream", keys, video }));
						if (!start.key) return { kind: "error", status: 410 };
						let rest = Buffer.alloc(0),
							done = false;
						return {
							kind: "bytes",
							download: String(start.name).replace(/\p{Cc}/gu, "_"),
							mime: keys.length > 1 ? "application/zip" : "application/octet-stream",
							headers: { "Cache-Control": "private, no-store" },
							read: async (_offset, length) => {
								while (rest.length < length && !done) {
									const got = JSON.parse(await worker.ask({ op: "pull", key: start.key }));
									if (typeof got.data !== "string") throw new Error("iCloud download interrupted");
									if (!got.data) done = true;
									else rest = Buffer.concat([rest, Buffer.from(got.data, "base64")]);
								}
								const block = rest.subarray(0, length);
								rest = rest.subarray(length);
								return block;
							},
						};
					},
				},
			},
		});
		const runtime = self.registry(ServerRuntime);

		self.onLive(async (ctx) => {
			root = join(runtime.value.dataDir, "server", "catherder.icloud");
			ctx.abortSignal?.addEventListener("abort", () => {
				for (const w of workers.values()) w.stop();
				workers.clear();
			});
		});
	});
	const path = (id: string) => {
		if (!root) throw new Error("Starting");
		return join(root, id);
	};
	thingServer(host, Account, {
		accepts: { 1: {} },
		deleted: async (thing) => {
			workers.get(thing)?.stop();
			await rm(path(thing), { recursive: true, force: true });
		},
		implement: ({ caller, thing }) => {
			function worker() {
				if (caller.kind !== "person") throw new Error("People only");
				let w = workers.get(thing);
				if (!w) {
					w = start(path(thing), () => {
						if (workers.get(thing) === w) workers.delete(thing);
						for (const [id, t] of tickets) if (t.worker === w) tickets.delete(id);
					});
					workers.set(thing, w);
				}
				return w;
			}
			return {
				ready: () => constant(true),
				query: async (q) => (q.op === "thumb" ? thumbnail(worker(), q.key) : worker().ask(q)),
				browse: async (q) => worker().ask(q),
				link: async ({ keys, video }, ctx) => {
					const by = ctx.principal as PiRoamPrincipal | undefined;
					if (by?.kind !== "person" || by.signIn === undefined) throw new Error("Sign in to download");
					const id = randomUUID();
					tickets.set(id, { person: by.person, worker: worker(), keys, video });
					setTimeout(() => tickets.delete(id), 60000).unref();
					return (await (await ctx.get(SignIns, {})).urlToken({ signIn: by.signIn, path: `${Media}/${id}` }, ctx))
						.url;
				},
			};
		},
	});
});
