import { createHash } from "node:crypto";
import { mkdir, readdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { constant, contribute, defineFacet, reportError, sleep, type ThingId } from "@earendil-works/pi-roam/v1";
import { effectsOpen, Http, OneThing, ServerRuntime, Things, thingServer } from "@earendil-works/pi-roam/v1/server";
import { Secrets, withSecret } from "@earendil-works/pi-roam/v1/server/secrets";
import { googleOAuth } from "catherder-google-auth/server";
import * as collaboration from "./agent-drafts.ts";
import {
	type Change,
	type EditResult,
	Mailbox,
	MicrosoftApp,
	type Sending,
	type SendResult,
	type Status,
} from "./contract.ts";
import { publishDrafts } from "./draft-sync.ts";
import * as drafts from "./drafts.ts";
import { inside } from "./folder-rules.ts";
import { changeFolder, interruptedMove, moveOnServer } from "./folder-server.ts";
import * as gmail from "./gmail.ts";
import * as mail from "./index.ts";
import { connection, serveMailAuth } from "./mail-auth.ts";
import { emptyFrame, framePath } from "./mail-frame.ts";
import type { Access } from "./microsoft.ts";
import { clientId, renew, serveMicrosoft } from "./microsoft-server.ts";
import { createFolder, moveMessages, requireFolder } from "./organize.ts";
import { mailPlugin } from "./plugin.ts";
import { gmailRetryMinutes, MailError, problem } from "./process.ts";
import { ImportProgress } from "./progress.ts";
import { readerStyle } from "./reader-style.ts";
import * as smtp from "./smtp.ts";
import { checkSending, deliver } from "./submission.ts";
import {
	type Account,
	appPassword,
	checkLogin,
	draftBox,
	GMAIL,
	gmailHost,
	type History,
	index,
	isGmail,
	load,
	prepare,
	serverMoves,
	store,
	syncConfig,
	syncDraftFolder,
	synchronize,
} from "./sync.ts";

const initial = { last: "", attempt: "", error: "" };
const history = (root: string) => load<History>(root, "history.json", initial);
const account = (root: string) => load<Account | null>(root, "account.json", null);
async function safe<T, F>(action: () => Promise<T>, fallback: F) {
	try {
		return { error: "", ...(await action()) };
	} catch (e) {
		return { ...fallback, error: problem(e) };
	}
}
export default defineFacet((host) => {
	serveMicrosoft(host);
	serveMailAuth(host);
	const tokens = new Map<ThingId, Access | gmail.Cached>();
	let current: ReturnType<typeof googleOAuth> = () => undefined;
	async function authenticated<T>(
		id: ThingId,
		config: Account,
		signal: AbortSignal,
		ctx: Parameters<typeof renew>[3],
		use: (bytes: Uint8Array) => Promise<T>,
		job?: { phase: string },
	) {
		if (!config.microsoft && !config.google)
			return withSecret(await ctx.get(Secrets, {}), { thing: id, token: config.token }, use, ctx);
		let access = tokens.get(id);
		if (config.google) {
			const phase = job?.phase;
			if (job) job.phase = "Checking Google sign-in";
			try {
				access = await gmail.forSync(
					id,
					config,
					current,
					access && "generation" in access ? access : undefined,
					ctx,
				);
			} catch (e) {
				tokens.delete(id);
				throw e;
			}
			if (job && phase) job.phase = phase;
			tokens.set(id, access);
		} else if (!access || "generation" in access || access.until <= Date.now()) {
			const phase = job?.phase;
			if (job) job.phase = "Refreshing Microsoft sign-in";
			access = await renew(id, config, signal, ctx);
			if (job && phase) job.phase = phase;
			tokens.set(id, access);
		}
		const bytes = Buffer.from(access.token);
		try {
			signal.throwIfAborted();
			return await use(bytes);
		} catch (e) {
			tokens.delete(id);
			throw e;
		} finally {
			bytes.fill(0);
		}
	}
	const jobs = new Map<
		string,
		{ phase: string; progress: ImportProgress; abort: AbortController; done: Promise<void> }
	>();
	const editing = new Set<string>();
	const draftVersions = new Map<ThingId, number>();
	let base = "";
	const rootOf = (id: string) => {
		if (!base || !/^[-a-zA-Z0-9_.]+$/.test(id) || id.startsWith("."))
			throw new MailError("Mail storage is not ready.");
		return join(base, id);
	};
	let canSync = () => false;
	let start: (id: ThingId) => void = () => {
		throw new MailError("Mail scheduler is starting.");
	};
	// One short delay per mailbox: combine consecutive edits from the UI and tools.
	const upcoming = new Map<ThingId, ReturnType<typeof setTimeout>>();
	function cancelUpcoming(id: ThingId) {
		clearTimeout(upcoming.get(id));
		upcoming.delete(id);
	}
	function syncSoon(id: ThingId) {
		cancelUpcoming(id);
		if (!canSync()) return;
		upcoming.set(
			id,
			setTimeout(() => {
				upcoming.delete(id);
				if (!canSync()) return;
				if (editing.has(id)) syncSoon(id);
				else start(id);
			}, 2000),
		);
	}
	contribute(host, mailPlugin.id("scheduler"), (self) => {
		self.contribute(Http, {
			csp: {
				// Pi's image and PDF viewers fetch the in-memory file; audio and video play it directly.
				"connect-src": ["blob:"],
				"media-src": ["blob:"],
				"frame-src": ["'self'"],
				// HTML attachment previews still use a locked-down srcdoc.
				"style-src": [`'sha256-${createHash("sha256").update(readerStyle).digest("base64")}'`],
			},
			routes: {
				// Public like a static asset: no credentials, mail or ids in either direction.
				[`GET ${framePath}/:policy`]: {
					public: true,
					handler: async (request) => emptyFrame(request.params.policy === "external", request.framer),
				},
			},
		});
		current = googleOAuth(self);
		const runtime = self.registry(ServerRuntime),
			things = self.get(Things, {}),
			enabled = effectsOpen(self, Mailbox.name);
		self.onLive(async (ctx) => {
			base = join(runtime.value.dataDir, "server", "catherder.imap-mailboxes");
			await mkdir(base, { recursive: true, mode: 0o700 });
			canSync = () => enabled.value && !ctx.abortSignal?.aborted;
			start = (id) => {
				if (!canSync()) throw new MailError("Mail sync is paused.");
				cancelUpcoming(id);
				if (jobs.has(id)) return;
				const root = rootOf(id);
				const job = {
					phase: "Connecting",
					progress: new ImportProgress(),
					abort: new AbortController(),
					done: Promise.resolve(),
				};
				jobs.set(id, job);
				const signal = AbortSignal.any([job.abort.signal, ...(ctx.abortSignal ? [ctx.abortSignal] : [])]);
				job.done = (async () => {
					const previous = await history(root);
					const next: History = { ...previous, attempt: new Date().toISOString(), error: "" };
					let gmailAccount = false;
					try {
						// Read after taking the job lock; a reconnect may have replaced the vault reference since scheduling.
						const config = await account(root);
						if (!config) throw new MailError("Finish configuring the account first.");
						gmailAccount = isGmail(config);
						await prepare(root, !!config.organize || !!config.draftFolder);
						let publicationError = "";
						const phase = config.organize ? "Syncing" : "Downloading";
						job.phase = phase;
						const counters = previous.changes?.length ? job.progress.counters : undefined;
						await authenticated(
							id,
							config,
							signal,
							ctx,
							async (bytes) => {
								if (config.organize && (await interruptedMove(root)))
									await changeFolder(root, config, bytes, signal);
								await synchronize(root, config, bytes, signal, counters);
								if (config.draftFolder) {
									job.phase = "Syncing drafts";
									try {
										await publishDrafts(root, config, (step) =>
											syncDraftFolder(root, config, bytes, signal, step),
										);
									} catch (e) {
										publicationError = `Draft sync failed. ${problem(e)}`;
									}
								}
							},
							job,
						);
						job.phase = "Indexing";
						if (!previous.last) await job.progress.measure(root, true);
						job.progress.indexing();
						await index(root, signal, !previous.last || counters ? job.progress.update : undefined);
						next.last = new Date().toISOString();
						next.error = publicationError;
						delete next.reconnect;
						delete next.retryAfter;
						if (config.organize) next.changes = [];
					} catch (e) {
						next.error = `${job.phase} failed. ${problem(e)}`;
						if (e instanceof gmail.Reconnect) next.reconnect = true;
						else if (gmailAccount) next.retryAfter = Date.now() + gmailRetryMinutes * 60000;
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
								const { attempt, changes, error, reconnect, retryAfter } = await history(root);
								if (isGmail(config) && (reconnect || (retryAfter ?? 0) > Date.now())) continue;
								// Resume pending edits after a restart. Failed syncs retry at the normal interval.
								const pending = config.organize && changes?.length && !error;
								if (!pending && attempt && Date.now() - Date.parse(attempt) < config.minutes * 60000) continue;
								if (
									(await things.kindOf({ thing: id }, ctx)) === Mailbox.name &&
									!editing.has(id) &&
									!upcoming.has(id) &&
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
				for (const id of upcoming.keys()) cancelUpcoming(id);
				await Promise.allSettled([...jobs.values()].map((j) => j.done));
			}
		});
	});
	thingServer(host, Mailbox, {
		accepts: { 2: {}, 3: {}, 4: {}, 5: {} },
		implement: (held) => {
			const { thing, self } = held;
			const app = self.get(OneThing, { kind: MicrosoftApp.name });
			const auth = connection(held);
			const root = () => rootOf(thing);
			function draftDir() {
				const { caller, granted } = held;
				if (caller.kind !== "person" || !granted.has("compose") || !/^[a-zA-Z0-9_-]+$/.test(caller.person))
					throw new MailError("Compose access is required.");
				return join(root(), "drafts", caller.person);
			}
			const humanDraftDir = (id: string) => drafts.personDir(root(), draftDir(), id);
			async function agentConfig() {
				if (held.caller.kind !== "agent" || !held.granted.has("agentCompose"))
					throw new MailError("Agent Compose access is required.");
				const config = await account(root());
				if (!config?.agentDrafts)
					throw new MailError("Agent drafting is off. A mailbox admin can enable it in Settings.");
				return config;
			}
			// A cheap change token for the existing status poll. It carries no draft data.
			async function changed<T>(operation: Promise<T>) {
				const result = await operation;
				draftVersions.set(thing, Math.max(Date.now(), (draftVersions.get(thing) ?? 0) + 1));
				return result;
			}
			// Use the same exclusion as account settings and refresh, including scheduled refresh.
			async function exclusive<T>(action: (path: string, config: Account, state: History) => Promise<T>) {
				if (jobs.has(thing))
					throw new MailError("Mailbox sync in progress. Use the status tool to check progress before retrying.");
				if (editing.has(thing)) throw new MailError("Wait for the current mailbox operation to finish.");
				editing.add(thing);
				try {
					const path = root();
					const config = await account(path);
					const state = await history(path);
					if (!config || !state.last) throw new MailError("Finish the initial mailbox sync first.");
					if (await interruptedMove(path)) throw new MailError("Refresh to reconcile the last folder move first.");
					return await action(path, config, state);
				} finally {
					editing.delete(thing);
				}
			}
			async function sending(settings: Sending | undefined, persist: boolean, ctx: Parameters<typeof renew>[3]) {
				return exclusive(async (path, config) => {
					if (held.caller.kind !== "person" || !held.granted.has("manage"))
						throw new MailError("Manage access is required.");
					if (settings) {
						if (!canSync()) throw new MailError("Mail is paused.");
						await checkSending(path, config, settings);
						const signal = ctx.abortSignal ?? new AbortController().signal;
						await authenticated(thing, config, signal, ctx, (bytes) =>
							smtp.verify(config, settings, bytes, signal),
						);
					}
					if (persist) await store(path, "account.json", { ...config, sending: settings });
					return {};
				});
			}
			async function send(
				{ id, revision }: { id: string; revision: number },
				retry: boolean,
				ctx: Parameters<typeof renew>[3],
			): Promise<SendResult> {
				try {
					if (held.caller.kind !== "person" || !held.granted.has("send"))
						throw new MailError("Human Send permission is required.");
					if (!canSync()) throw new MailError("Mail is paused.");
					return await exclusive(async (path, config, state) => {
						const settings = config.sending;
						if (!settings) throw new MailError("Sending is disabled for this mailbox.");
						const ref = { dir: await humanDraftDir(id), id };
						const signal = ctx.abortSignal ?? new AbortController().signal;
						const result = await changed(
							authenticated(thing, config, signal, ctx, (bytes) =>
								deliver(path, config, ref, revision, retry, {
									submit: (message) => smtp.submit(config, settings, bytes, signal, message),
									push: (step) => syncDraftFolder(path, config, bytes, signal, step),
								}),
							),
						);
						if (result.outcome === "filed") {
							await store(path, "history.json", { ...state, revision: (state.revision ?? 0) + 1 }).catch(
								() => {},
							);
						}
						return result;
					});
				} catch (e) {
					return { outcome: retry ? "accepted" : "rejected", error: problem(e) };
				}
			}
			async function edit(
				action: Change["action"],
				from: string,
				folder: string,
				ids: string[],
				ctx: Parameters<typeof renew>[3],
			): Promise<EditResult> {
				const result: EditResult = { changed: 0, failed: [], pending: 0, error: "" };
				try {
					await exclusive(async (path, config, state) => {
						if (!config.organize)
							throw new MailError(
								"Organizing is off for this mailbox. An administrator can enable it in Settings.",
							);
						const to = action === "trash" ? config.organize.trashFolder : folder;
						if (!to && action !== "read") throw new MailError("Choose a Trash folder in mailbox settings first.");
						const changes = state.changes ?? [];
						result.pending = changes.reduce((sum, c) => sum + c.count, 0);
						if (action === "read") {
							result.changed = await mail.markRead(path, ids);
						} else if (action === "create_folder") {
							await createFolder(path, to);
							result.changed = 1;
						} else {
							if (serverMoves(config)) {
								if (!canSync()) throw new MailError("Mail sync is paused.");
								if (state.error || changes.length)
									throw new MailError(
										"Refresh or wait for pending changes to sync before moving messages on the server.",
									);
								const signal = ctx.abortSignal ?? new AbortController().signal;
								// An acknowledged or interrupted MOVE needs a pull, never automatic replay.
								let sent = false;
								try {
									const batch = await authenticated(thing, config, signal, ctx, (bytes) =>
										moveOnServer(path, config, bytes, signal, { from, to, ids }, () => {
											sent = true;
										}),
									);
									result.changed = batch.changed;
									result.failed = batch.failed;
								} finally {
									if (sent && canSync()) start(thing);
								}
								return;
							}
							const batch = await moveMessages(path, from, to, ids);
							result.changed = batch.changed;
							result.failed = batch.failed;
						}
						if (!result.changed) return;
						// Display summary only. Maildir and mbsync state, not this list, drive synchronization.
						const entry = changes.find((c) => c.action === action && c.from === from && c.to === to);
						if (entry) entry.count += result.changed;
						else changes.push({ action, from, to, count: result.changed });
						result.pending += result.changed;
						await store(path, "history.json", { ...state, changes, revision: (state.revision ?? 0) + 1 });
						if (action !== "read") await index(path, ctx.abortSignal);
						if (config.minutes && !state.reconnect && (state.retryAfter ?? 0) <= Date.now()) syncSoon(thing);
					});
				} catch (e) {
					if (!(e instanceof MailError)) reportError("Mail: local edit failed", e, ctx);
					result.error =
						(result.changed ? "Local changes were made. Refresh before trying again. " : "") + problem(e);
				}
				return result;
			}
			return {
				ready: () => constant(true),
				setSending: ({ sending: settings }, ctx) => safe(() => sending(settings, true, ctx), {}),
				testSending: ({ sending: settings }, ctx) => safe(() => sending(settings, false, ctx), {}),
				sendDraft: (args, ctx) => send(args, false, ctx),
				retryFiling: (args, ctx) => send(args, true, ctx),
				listDrafts: () =>
					safe(async () => drafts.forPerson(root(), draftDir(), (await account(root()))?.draftFolder), {
						drafts: [],
					}),
				loadDraft: ({ id }) =>
					safe(async () => drafts.load(await humanDraftDir(id), id, (await account(root()))?.draftFolder), {
						revision: 0,
					}),
				saveDraft: ({ id, revision, draft }) =>
					safe(
						async () => {
							const dir = await humanDraftDir(id);
							const save = drafts.save(dir, id, revision, draft, (await account(root()))?.draftFolder);
							// Do not broadcast activity on personal working copies to other editors.
							return dir === drafts.teamDir(root()) ? changed(save) : save;
						},
						{ revision },
					),
				discardDraft: ({ id, revision }) =>
					safe(async () => {
						const dir = await humanDraftDir(id);
						const discard = drafts.discard(dir, id, revision, (await account(root()))?.draftFolder);
						return dir === drafts.teamDir(root()) ? changed(discard) : discard;
					}, {}),
				shareDraft: ({ id, revision, shared }) =>
					safe(async () => {
						if (shared && !(await account(root()))?.agentDrafts)
							throw new MailError("Enable agent drafting in mailbox settings first.");
						await changed(drafts.share(await humanDraftDir(id), id, revision, shared));
						return {};
					}, {}),
				setAgentDrafts: ({ enabled }) =>
					safe(
						() =>
							exclusive(async (path, config) => {
								await store(path, "account.json", { ...config, agentDrafts: enabled });
								return {};
							}),
						{},
					),
				agentListDrafts: () =>
					safe(async () => drafts.forAgent(root(), (await agentConfig()).draftFolder), { drafts: [] }),
				agentGetDraft: ({ id }) => safe(async () => collaboration.get(root(), await agentConfig(), id), {}),
				agentCreateDraft: (input) =>
					safe(async () => changed(collaboration.create(root(), await agentConfig(), input)), {}),
				agentReplyDraft: ({ messageId, replyAll, ...input }) =>
					safe(
						async () =>
							changed(collaboration.create(root(), await agentConfig(), input, { messageId, replyAll })),
						{},
					),
				agentUpdateDraft: ({ id, revision, ...input }) =>
					safe(async () => changed(collaboration.update(root(), await agentConfig(), id, revision, input)), {}),
				status: async (_args, ctx): Promise<Status> => {
					const config = await account(root());
					const gmailAccount = config && isGmail(config);
					// Never pair pre-sync history with a just-finished job's idle phase.
					const job = jobs.get(thing);
					const state = await history(root());
					if (job && !state.last && job.phase === "Downloading") await job.progress.measure(root());
					return {
						app: app.thing.value,
						microsoft: !!config?.microsoft,
						...(gmailAccount ? { gmail: config.google ? ("oauth" as const) : ("password" as const) } : {}),
						...(config?.google ? { registration: config.google.binding.registration } : {}),
						clientReady: !config || config.microsoft ? !!(await clientId(ctx)) : false,
						host: config?.host ?? "",
						port: config?.port ?? 993,
						user: config?.user ?? "",
						email: config?.email ?? "",
						minutes: config?.minutes ?? 5,
						last: state.last,
						attempt: state.attempt,
						error: state.error,
						organizing: !!config?.organize,
						draftFolder: config?.draftFolder,
						agentDrafts: !!config?.agentDrafts,
						sending: config?.sending,
						smtpConsent: !!config?.microsoft?.smtp,
						...(held.granted.has("compose") && draftVersions.has(thing)
							? { draftVersion: draftVersions.get(thing) }
							: {}),
						trashFolder: config?.organize?.trashFolder ?? "",
						changes: state.changes ?? [],
						revision: state.revision ?? 0,
						available: !!state.last,
						syncSoon: upcoming.has(thing),
						phase: job?.phase ?? (editing.has(thing) ? "Updating" : ""),
						...(job ? { progress: job.progress.snapshot() } : {}),
					};
				},
				setDrafts: ({ draftFolder }, ctx) =>
					safe(
						() =>
							exclusive(async (path, config) => {
								if (draftFolder) {
									if (draftFolder === config.sending?.sentFolder)
										throw new MailError("Choose different folders for Drafts and Sent.");
									draftBox({ ...config, draftFolder });
									await requireFolder(path, draftFolder);
									if (!/^[^@\s]+@[^@\s]+$/.test(config.email || config.user))
										throw new MailError("Set the mailbox email address before enabling draft sync.");
								}
								if (draftFolder !== config.draftFolder && config.draftFolder) {
									for await (const ref of drafts.refs(path))
										await drafts.modify(ref, (saved) => {
											const sync = saved.sync!;
											if (
												sync.folder === config.draftFolder &&
												(sync.uploading || sync.retire || sync.discarded)
											)
												throw new MailError(
													"Refresh to finish the previous Drafts operation before changing folders.",
												);
											return undefined;
										});
								}
								if (!config.organize && !!config.draftFolder !== !!draftFolder) {
									await prepare(path, !!draftFolder);
									await index(path, ctx.abortSignal);
								}
								await store(path, "account.json", { ...config, draftFolder: draftFolder || undefined });
								return {};
							}),
						{},
					),
				setOrganizing: ({ enabled, trashFolder }, ctx) =>
					safe(
						() =>
							exclusive(async (path, config, state) => {
								if (!enabled && state.changes?.length)
									throw new MailError("Sync pending changes before turning organizing off.");
								if (enabled && trashFolder && config.sending?.sentFolder === trashFolder)
									throw new MailError("Choose different folders for Trash and Sent.");
								if (enabled && trashFolder && config.draftFolder === trashFolder)
									throw new MailError("Choose different folders for Trash and Drafts.");
								if (enabled && trashFolder) await requireFolder(path, trashFolder);
								if (enabled !== !!config.organize) {
									await prepare(path, enabled || !!config.draftFolder);
									await index(path, ctx.abortSignal);
								}
								await store(path, "account.json", {
									...config,
									organize: enabled ? { trashFolder } : undefined,
								});
								return {};
							}),
						{},
					),
				mark_read: ({ messages }, ctx) => edit("read", "", "", messages, ctx),
				move_folder: (request, ctx) =>
					safe(
						() =>
							exclusive(async (path, config, state) => {
								if (!config.organize) throw new MailError("Organizing is off for this mailbox.");
								if (!canSync()) throw new MailError("Mail sync is paused.");
								if (state.changes?.length || state.error)
									throw new MailError("Finish syncing the mailbox before moving folders.");
								const signal = ctx.abortSignal ?? new AbortController().signal;
								if (config.sending?.sentFolder && inside(config.sending.sentFolder, request.from))
									throw new MailError("Cannot move the configured Sent folder or its parent.");
								if (config.draftFolder && inside(config.draftFolder, request.from))
									throw new MailError("Cannot move the configured Drafts folder or its parent.");
								const to = await authenticated(thing, config, signal, ctx, (bytes) =>
									changeFolder(path, config, bytes, signal, request),
								);
								await store(path, "history.json", { ...state, revision: (state.revision ?? 0) + 1 });
								try {
									await index(path);
								} catch {
									throw new MailError("Folder moved. Refresh to finish indexing.");
								}
								return { to };
							}),
						{ to: "" },
					),
				create_folder: ({ folder }, ctx) => edit("create_folder", "", folder, [], ctx),
				move: ({ from, to, messages }, ctx) => edit("move", from, to, messages, ctx),
				trash: ({ from, messages }, ctx) => edit("trash", from, "", messages, ctx),
				googleRegistrations: async (_args, ctx) => {
					try {
						return await auth.registrations(ctx);
					} catch (e) {
						return { available: false, choices: [], error: problem(e) };
					}
				},
				startSignIn: async (args, ctx) => auth.start(await account(root()), args, ctx),
				finishSignIn: ({ attempt }, ctx) =>
					safe(async () => {
						if (editing.has(thing)) throw new MailError("Another operation is in progress. Try again.");
						editing.add(thing);
						try {
							if (!canSync())
								throw new MailError("Mail sync is paused. Resume it before connecting an account.");
							await jobs.get(thing)?.done;
							const path = root();
							const old = await account(path);
							await prepare(path, !!old?.organize || !!old?.draftFolder);
							const { config, access } = await auth.finish(old, attempt, path, ctx);
							const secrets = await ctx.get(Secrets, {});
							try {
								await store(path, "account.json", {
									...config,
									organize: old?.organize,
									draftFolder: old?.draftFolder,
									agentDrafts: old?.agentDrafts,
									sending: old?.sending,
								});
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
							const gmailAccount = gmailHost(fields.host);
							if (gmailAccount) {
								fields.host = GMAIL;
								fields.email = fields.user;
								if (password) password = appPassword(password);
							}
							const settings = syncConfig(fields);
							const path = root();
							const old = await account(path);
							if (old && (fields.host !== old.host || fields.port !== old.port || fields.user !== old.user))
								throw new MailError("Use a new Mailbox for another account.");
							const email = (fields.email ?? old?.email ?? "").trim();
							if (email && !/^[^\s@]+@[^\s@]+$/.test(email)) throw new MailError("Enter a valid email address.");
							if (old?.google && password)
								throw new MailError("This Gmail mailbox uses Google sign-in, not a password.");
							if (old?.microsoft && password)
								throw new MailError("Microsoft mailboxes use sign-in, not passwords.");
							if ((!old && !password) || /[\0\r\n]/.test(password))
								throw new MailError("Enter a single-line password.");
							await prepare(path, !!old?.organize || !!old?.draftFolder);
							const secrets = await ctx.get(Secrets, {});
							let token = old?.token;
							if (password) {
								if (!canSync())
									throw new MailError("Mail sync is paused. Resume it before checking credentials.");
								const value = new TextEncoder().encode(password);
								try {
									await writeFile(join(path, ".mbsyncrc"), settings, { mode: 0o600 });
									await checkLogin(path, fields, value, ctx.abortSignal);
									token = await secrets.put({ thing, value }, ctx);
								} finally {
									value.fill(0);
								}
							}
							if (!token) throw new MailError("Enter an IMAP password.");
							const config = {
								...fields,
								email,
								token,
								...(old?.microsoft ? { microsoft: old.microsoft } : {}),
								...(old?.google ? { google: old.google } : {}),
							};
							try {
								await store(path, "account.json", {
									...config,
									organize: old?.organize,
									draftFolder: old?.draftFolder,
									agentDrafts: old?.agentDrafts,
									sending: old?.sending,
								});
							} catch (e) {
								if (password) await secrets.remove({ thing, token }, ctx);
								throw e;
							}
							if (!config.minutes) cancelUpcoming(thing);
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
				// Pi grants the same Read methods for every provider. These only use the local index and Maildir.
				run: ({ command, args }) =>
					safe(async () => ({ output: await mail.run(root(), command, args) }), { output: "" }),
				folders: () => safe(async () => ({ folders: await mail.folders(root()) }), { folders: [] }),
				list: (args) =>
					safe(
						async () => {
							const path = root();
							if (
								!args.query.trim() &&
								args.folder &&
								held.caller.kind === "person" &&
								held.granted.has("compose") &&
								args.folder === (await account(path))?.draftFolder
							) {
								const local = await drafts.forPerson(path, draftDir(), args.folder);
								return mail.list(
									path,
									args,
									local.drafts.flatMap((d) => d.messageIds ?? []),
								);
							}
							return mail.list(path, args);
						},
						{ rows: [], total: 0, more: false },
					),
				replyReferences: ({ id }) =>
					safe(async () => ({ references: await mail.replyReferences(root(), id) }), { references: [] }),
				openMail: ({ id, thread }) =>
					safe(async () => ({ letters: await mail.openMail(root(), id, thread) }), { letters: [] }),
				download: ({ id, part }) => safe(async () => ({ content: await mail.download(root(), id, part) }), {}),
			};
		},
		deleted: async (thing) => {
			cancelUpcoming(thing);
			draftVersions.delete(thing);
			const job = jobs.get(thing);
			job?.abort.abort();
			await job?.done;
			tokens.delete(thing);
			await rm(rootOf(thing), { recursive: true, force: true });
		},
	});
});
