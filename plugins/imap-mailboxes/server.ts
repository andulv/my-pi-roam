import { createHash } from "node:crypto";
import { mkdir, readdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { constant, contribute, defineFacet, reportError, sleep, type ThingId } from "@earendil-works/pi-roam/v1";
import { effectsOpen, Http, OneThing, ServerRuntime, Things, thingServer } from "@earendil-works/pi-roam/v1/server";
import { Secrets, withSecret } from "@earendil-works/pi-roam/v1/server/secrets";
import { Mailbox, MicrosoftApp, type Status } from "./contract.ts";
import * as mail from "./index.ts";
import type { Access } from "./microsoft.ts";
import { clientId, connection, renew, serveMicrosoft } from "./microsoft-server.ts";
import { mailPlugin } from "./plugin.ts";
import { MailError, problem } from "./process.ts";
import { readerStyle } from "./reader-style.ts";
import { type Account, type History, index, load, prepare, pull, store, syncConfig } from "./sync.ts";

const initial = { last: "", attempt: "", error: "" };
const history = (root: string) => load<History>(root, "history.json", initial);
const account = (root: string) => load<Account | null>(root, "account.json", null);
async function safe<T, F>(action: () => Promise<T>, fallback: F) {
	try {
		return { ...(await action()), error: "" };
	} catch (e) {
		return { ...fallback, error: problem(e) };
	}
}
export default defineFacet((host) => {
	serveMicrosoft(host);
	const tokens = new Map<ThingId, Access>();
	const jobs = new Map<string, { phase: string; abort: AbortController; done: Promise<void> }>();
	const editing = new Set<string>();
	let base = "";
	const rootOf = (id: string) => {
		if (!base || !/^[-a-zA-Z0-9_.]+$/.test(id) || id.startsWith("."))
			throw new MailError("Mail storage is not ready.");
		return join(base, id);
	};
	let start: (id: ThingId) => void = () => {
		throw new MailError("Mail scheduler is starting.");
	};
	contribute(host, mailPlugin.id("scheduler"), (self) => {
		self.contribute(Http, {
			csp: {
				// Pi's image and PDF viewers fetch the in-memory file; audio and video play it directly.
				"connect-src": ["blob:"],
				"media-src": ["blob:"],
				// Sandboxed srcdoc inherits Pi's policy. Permit only our exact, static reader stylesheet.
				"style-src": [`'sha256-${createHash("sha256").update(readerStyle).digest("base64")}'`],
			},
		});
		const runtime = self.registry(ServerRuntime),
			secrets = self.get(Secrets, {}),
			things = self.get(Things, {}),
			enabled = effectsOpen(self, Mailbox.name);
		self.onLive(async (ctx) => {
			base = join(runtime.value.dataDir, "server", "catherder.imap-mailboxes");
			await mkdir(base, { recursive: true, mode: 0o700 });
			start = (id) => {
				if (!enabled.value || ctx.abortSignal?.aborted) throw new MailError("Mail sync is paused.");
				if (jobs.has(id)) return;
				const root = rootOf(id);
				const job = { phase: "Syncing", abort: new AbortController(), done: Promise.resolve() };
				jobs.set(id, job);
				const signal = AbortSignal.any([job.abort.signal, ...(ctx.abortSignal ? [ctx.abortSignal] : [])]);
				job.done = (async () => {
					const previous = await history(root);
					const next = { ...previous, attempt: new Date().toISOString(), error: "" };
					try {
						// Read after taking the job lock; a reconnect may have replaced the vault reference since scheduling.
						const config = await account(root);
						if (!config) throw new MailError("Finish configuring the account first.");
						await prepare(root);
						if (config.microsoft) {
							let access = tokens.get(id);
							if (!access || access.until <= Date.now()) {
								access = await renew(id, config, signal, ctx);
								tokens.set(id, access);
							}
							const bytes = Buffer.from(access.token);
							try {
								await pull(root, config, bytes, signal);
							} catch (e) {
								tokens.delete(id);
								throw e;
							} finally {
								bytes.fill(0);
							}
						} else
							await withSecret(
								secrets,
								{ thing: id, token: config.token },
								(value) => pull(root, config, value, signal),
								ctx,
							);
						job.phase = "Indexing";
						await index(root, signal);
						next.last = new Date().toISOString();
					} catch (e) {
						next.error = problem(e);
					}
					await store(root, "history.json", next);
				})()
					.catch((e) => reportError("Mail: cannot save sync status", e, ctx))
					.finally(() => jobs.delete(id));
			};
			try {
				while (!ctx.abortSignal?.aborted) {
					for (const [id, access] of tokens) if (access.until <= Date.now()) tokens.delete(id);
					if (enabled.value)
						for (const dir of await readdir(base, { withFileTypes: true })) {
							if (!dir.isDirectory()) continue;
							const id = dir.name as ThingId;
							try {
								const root = rootOf(id),
									config = await account(root);
								if (!config?.minutes) continue;
								const attempt = (await history(root)).attempt;
								if (attempt && Date.now() - Date.parse(attempt) < config.minutes * 60000) continue;
								if (
									(await things.kindOf({ thing: id }, ctx)) === Mailbox.name &&
									!editing.has(id) &&
									!jobs.has(id)
								)
									start(id);
							} catch (e) {
								if (!ctx.abortSignal?.aborted) reportError("Mail: scheduled refresh failed", e, ctx);
							}
						}
					await sleep(15000, ctx);
				}
			} finally {
				await Promise.allSettled([...jobs.values()].map((j) => j.done));
			}
		});
	});
	thingServer(host, Mailbox, {
		implement: ({ thing, caller, self }) => {
			const app = self.get(OneThing, { kind: MicrosoftApp.name });
			const microsoft = connection(thing, caller);
			const root = () => rootOf(thing);
			return {
				ready: () => constant(true),
				status: async (_args, ctx): Promise<Status> => {
					const config = await account(root());
					const state = await history(root());
					return {
						app: app.thing.value,
						microsoft: !!config?.microsoft,
						clientReady: !config || config.microsoft ? !!(await clientId(ctx)) : false,
						host: config?.host ?? "",
						port: config?.port ?? 993,
						user: config?.user ?? "",
						email: config?.email ?? "",
						minutes: config?.minutes ?? 5,
						...state,
						available: !!state.last,
						phase: jobs.get(thing)?.phase ?? "",
					};
				},
				startSignIn: async (args, ctx) => microsoft.start(await account(root()), args, ctx),
				finishSignIn: ({ attempt }, ctx) =>
					safe(async () => {
						if (editing.has(thing)) throw new MailError("Another operation is in progress. Try again.");
						editing.add(thing);
						try {
							await jobs.get(thing)?.done;
							const path = root();
							const old = await account(path);
							await prepare(path);
							const { config, access } = await microsoft.finish(old, attempt, ctx);
							const secrets = await ctx.get(Secrets, {});
							try {
								await store(path, "account.json", config);
							} catch (e) {
								await secrets.remove({ thing, token: config.token }, ctx);
								throw e;
							}
							tokens.set(thing, access);
							if (old) await secrets.remove({ thing, token: old.token }, ctx);
							start(thing);
							return {};
						} finally {
							editing.delete(thing);
						}
					}, {}),
				configure: ({ password, ...fields }, ctx) =>
					safe(async () => {
						if (editing.has(thing) || jobs.has(thing))
							throw new MailError("Wait for the current operation to finish.");
						editing.add(thing);
						try {
							syncConfig(fields);
							const path = root();
							const old = await account(path);
							if (old && (fields.host !== old.host || fields.port !== old.port || fields.user !== old.user))
								throw new MailError("Use a new Mailbox for another account.");
							const email = (fields.email ?? old?.email ?? "").trim();
							if (email && !/^[^\s@]+@[^\s@]+$/.test(email)) throw new MailError("Enter a valid email address.");
							if (old?.microsoft && password)
								throw new MailError("Microsoft mailboxes use sign-in, not passwords.");
							if ((!old && !password) || /[\0\r\n]/.test(password))
								throw new MailError("Enter a single-line password.");
							await prepare(path);
							const secrets = await ctx.get(Secrets, {});
							const token = password
								? await secrets.put({ thing, value: new TextEncoder().encode(password) }, ctx)
								: old!.token;
							const config = {
								...fields,
								email,
								token,
								...(old?.microsoft ? { microsoft: old.microsoft } : {}),
							};
							await store(path, "account.json", config);
							if (old && password) await secrets.remove({ thing, token: old.token }, ctx);
							if (!old || password) start(thing);
							return {};
						} finally {
							editing.delete(thing);
						}
					}, {}),
				refresh: () =>
					safe(async () => {
						const config = await account(root());
						if (!config || editing.has(thing)) throw new MailError("Finish configuring the account first.");
						start(thing);
						return {};
					}, {}),
				run: ({ command, args }) =>
					safe(async () => ({ output: await mail.run(root(), command, args) }), { output: "" }),
				folders: () => safe(async () => ({ folders: await mail.folders(root()) }), { folders: [] }),
				list: (args) => safe(() => mail.list(root(), args), { rows: [], more: false }),
				openMail: ({ id, thread }) =>
					safe(async () => ({ letters: await mail.openMail(root(), id, thread) }), { letters: [] }),
				download: ({ id, part }) => safe(async () => ({ content: await mail.download(root(), id, part) }), {}),
			};
		},
		deleted: async (thing) => {
			const job = jobs.get(thing);
			job?.abort.abort();
			await job?.done;
			tokens.delete(thing);
			await rm(rootOf(thing), { recursive: true, force: true });
		},
	});
});
