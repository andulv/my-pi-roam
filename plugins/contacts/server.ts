import { isDeepStrictEqual } from "node:util";
import {
	allow,
	type Ctx,
	constant,
	defineFacet,
	deny,
	int,
	invalid,
	method,
	obj,
	PersonId,
	type PiRoamPrincipal,
	ThingId,
	WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import {
	callerKey,
	callerOfPrincipal,
	givesTo,
	ServerRuntime,
	Things,
	thingServer,
} from "@earendil-works/pi-roam/v1/server";
import { CredentialSignIns } from "@earendil-works/pi-roam/v1/server/auth";
import { Secrets, withSecret } from "@earendil-works/pi-roam/v1/server/secrets";
import { type Account, type CloudLogin, connection, flow, providers, serveAuth } from "./auth.ts";
import { type AccountStatus, Book, BookDraft, BookInput, type DavLogin, draftThing } from "./contract.ts";
import { type Directory, destroy, open } from "./database.ts";
import { type DavAccount, dav } from "./dav.ts";
import { messages } from "./messages.ts";
import { BookError, Conflict, check } from "./model.ts";
import { contactsPlugin } from "./plugin.ts";
import { provider } from "./providers.ts";

type Context = Ctx<PiRoamPrincipal>;
const Updates = contactsPlugin.local("updates", {
	version: 6,
	params: { thing: ThingId },
	members: {
		prepare: method(obj({ input: BookInput, person: PersonId, workspace: WorkspaceId })),
		revision: int(),
		notify: method(obj({})),
		clear: method(obj({})),
	},
});
function problem(e: unknown) {
	return e instanceof BookError
		? e.message
		: "Could not complete this change. Refresh the address book before retrying.";
}
const ok = { error: "", id: "", count: 0 };

type Tested = { login: DavLogin; workspace: WorkspaceId; ids: string[] };
async function discover({ user, password, dav: target }: DavLogin, ctx: Context) {
	const value = Buffer.from(password);
	try {
		const found = await dav(user, value, target, ctx.abortSignal).discover();
		return found.map(({ id, name, readOnly }) => ({ id, name, readOnly }));
	} finally {
		value.fill(0);
	}
}
async function saveDav(
	db: Directory,
	thing: ThingId,
	{ user, password, dav: target }: DavLogin,
	book: string,
	ctx: Context,
	old?: DavAccount,
) {
	const value = Buffer.from(password);
	try {
		const client = dav(user, value, target, ctx.abortSignal);
		const result = await client.snapshot(book, db.remoteSnapshot(), old);
		const secrets = await ctx.get(Secrets, {});
		const token = await secrets.put({ thing, value }, ctx);
		try {
			db.replace({ provider: "carddav", token, email: user, book: result.book, dav: client.target }, result.entries);
		} catch (e) {
			await secrets.remove({ thing, token }, ctx);
			throw e;
		}
		if (old) await secrets.remove({ thing, token: old.token }, ctx);
		return { count: result.entries.length };
	} finally {
		value.fill(0);
	}
}
async function saveCloud(
	db: Directory,
	thing: ThingId,
	{ account, access }: CloudLogin,
	ctx: Context,
	old?: Account | null,
) {
	const secrets = await ctx.get(Secrets, {});
	try {
		const entries = await provider(account.provider, access, ctx.abortSignal).list();
		db.replace(account, entries);
	} catch (e) {
		await secrets.remove({ thing, token: account.token }, ctx);
		throw e;
	}
	if (old) await secrets.remove({ thing, token: old.token }, ctx);
	return {};
}
export function serverAt(base?: string) {
	return defineFacet((host) => {
		serveAuth(host);
		// An authorized person's draft can discover books, but cannot write contacts or persist a credential.
		host.serve(
			BookDraft,
			({ workspace }, principal, _, self) => {
				const caller = callerOfPrincipal(principal);
				if (caller.kind !== "person") throw invalid("args", "Only people can make address books.");
				const auth = connection({ self, caller, workspace, thing: draftThing(workspace) });
				const signIns = self.get(CredentialSignIns, { person: caller.person });
				return {
					registrations: (_, ctx) => auth.registrations(ctx),
					startSignIn: (input, ctx) => auth.start(null, input, ctx),
					testCardDav: async (login, ctx) => {
						try {
							const here = await (await ctx.get(Things, {})).answerOf(
								{ workspace, thing: workspace, callerKey: callerKey(principal) },
								ctx,
							);
							if (!here?.makes?.includes(Book.name))
								throw new BookError("You cannot create address books here.");
							const books = await discover(login, ctx);
							const credential: Tested = { workspace, login, ids: books.map((b) => b.id) };
							const attempt = await signIns.hold({ flow, credential }, ctx);
							return { books, attempt, error: "" };
						} catch (e) {
							return { books: [], error: problem(e) };
						}
					},
					forget: (input, ctx) => signIns.cancel(input, ctx),
				};
			},
			{
				admit: ({ workspace }, principal, self) => {
					const caller = callerOfPrincipal(principal);
					const denied = deny("contacts: cannot create address books here", messages.message("unavailable"));
					if (caller.kind !== "person") return constant(denied);
					return self.derive([givesTo(self, workspace, caller)], ([answers]) =>
						answers[workspace]?.makes?.includes(Book.name) ? allow({}) : denied,
					);
				},
			},
		);
		// Serialize writes (including refresh-token rotation) across every holder of the same book.
		const busy = new Set<ThingId>();
		host.serve(Updates, ({ thing }, self) => {
			const runtime = self.registry(ServerRuntime);
			const revision = self.writable(0);
			const apps = providers(self);
			return {
				revision: self.derive([revision], ([n]) => n),
				prepare: async ({ input, person, workspace }, ctx) => {
					const { provider, attempt, book } = input;
					if (!attempt || !provider || provider === "local")
						throw invalid("args", "Finish setup before creating the address book.");
					const db = open(base ?? runtime.value.dataDir, thing, provider);
					try {
						if (provider === "carddav") {
							const signIns = await ctx.get(CredentialSignIns, { person });
							const { credential } = await signIns.adopt({ attempt, flow, thing: null }, ctx);
							const tested = credential as Tested;
							if (tested.workspace !== workspace || !book || !tested.ids.includes(book))
								throw new BookError("Test the connection and select an address book.");
							await saveDav(db, thing, tested.login, book, ctx);
						} else {
							const auth = connection({ self, thing, workspace, caller: { kind: "person", person } }, apps);
							await saveCloud(db, thing, await auth.finish(null, attempt, ctx, provider), ctx);
						}
					} catch (error) {
						const detail = error instanceof BookError ? error.message : "Setup expired or could not finish.";
						throw invalid("args", detail, { message: messages.message("makeFailed", detail) });
					} finally {
						db.close();
					}
					return null;
				},
				notify: async () => {
					revision.set(revision.value + 1);
					return null;
				},
				clear: async () => {
					destroy(base ?? runtime.value.dataDir, thing);
					return null;
				},
			};
		});
		thingServer(host, Book, {
			making: async ({ thing, input, by, workspace }, ctx) => {
				if (!input.provider || input.provider === "local") {
					if (input.attempt || input.book) throw invalid("args", "Local address books do not accept credentials.");
					return;
				}
				if (by.kind !== "person" || !input.attempt)
					throw invalid("args", "Finish setup before creating the address book.");
				await (await ctx.get(Updates, { thing })).prepare({ input, person: by.person, workspace }, ctx);
			},
			deleted: async (thing, ctx) => {
				await (await ctx.get(Updates, { thing })).clear({}, ctx);
			},
			implement: (args) => {
				const { self, thing } = args;
				const runtime = self.registry(ServerRuntime);
				const database = self.open(
					async () => open(base ?? runtime.value.dataDir, thing),
					(db) => db.close(),
				);
				const updates = self.get(Updates, { thing });
				const auth = connection(args);
				async function change(
					source: string,
					ctx: Context,
					work: (account: Account | null) => Promise<Partial<typeof ok>>,
					saving = false,
				) {
					if (busy.has(thing)) return { ...ok, error: "This book is busy. Wait for the other change to finish." };
					busy.add(thing);
					try {
						const { account } = database.value.info(source);
						const result = await work(account);
						await updates.notify({}, ctx);
						return { ...ok, ...result };
					} catch (e) {
						return { ...ok, error: problem(e), ...(saving && e instanceof Conflict && { conflict: true }) };
					} finally {
						busy.delete(thing);
					}
				}
				async function retire(token: string, ctx: Context) {
					await (await ctx.get(Secrets, {})).remove({ thing, token }, ctx);
				}
				async function remote(account: Exclude<Account, DavAccount>, ctx: Context) {
					return provider(account.provider, await auth.access(account, ctx), ctx.abortSignal);
				}
				async function withDav<T>(
					account: DavAccount,
					ctx: Context,
					work: (client: ReturnType<typeof dav>) => Promise<T>,
				) {
					const secrets = await ctx.get(Secrets, {});
					return withSecret(
						secrets,
						{ thing, token: account.token },
						(bytes) => work(dav(account.email, bytes, account.dav, ctx.abortSignal)),
						ctx,
					);
				}
				// The login can be a private mailbox username, not a shareable email address.
				function visible<T extends AccountStatus>(page: T) {
					if (page.provider === "carddav" && !args.granted.has("manage")) {
						page.email = "";
						delete page.dav;
					}
					return page;
				}
				return {
					revision: () => updates.revision,
					accountStatus: async () => visible(database.value.status()),
					list: async (query) => visible(database.value.list(query)),
					exportCards: async ({ id }) => {
						try {
							return { error: "", content: database.value.exportCards(id) };
						} catch (e) {
							return { error: problem(e), content: "" };
						}
					},
					importCards: ({ source, content }, ctx) =>
						change(source, ctx, async () => ({ count: database.value.importCards(content) })),
					save: ({ source, card }, ctx) =>
						change(
							source,
							ctx,
							async (account) => {
								const prev = card.id ? database.value.current(card.id, card.revision) : null;
								check(card, prev?.card.fields);
								let saved = prev?.remote ?? null;
								if (prev?.card.readOnly || (account?.provider === "carddav" && account.book.readOnly))
									throw new BookError("This contact is read-only.");
								if (account && !isDeepStrictEqual(prev?.card.fields, card.fields)) {
									saved =
										account.provider === "carddav"
											? await withDav(account, ctx, (client) =>
													client.save(account.book, prev?.remote ?? null, card.fields),
												)
											: await (await remote(account, ctx)).save(saved, card.fields);
								}
								return { id: database.value.save(card, saved) };
							},
							true,
						),
					remove: ({ source, id, revision }, ctx) =>
						change(source, ctx, async (account) => {
							const prev = database.value.current(id, revision);
							const item = prev.remote;
							if (account && item) {
								if (account.provider === "carddav")
									await withDav(account, ctx, (client) => client.remove(account.book, item));
								else await (await remote(account, ctx)).remove(item);
							}
							database.value.remove(id, revision);
							return {};
						}),
					registrations: (_, ctx) => auth.registrations(ctx),
					startSignIn: async (input, ctx) => {
						const { account } = database.value.info();
						if (!account) throw invalid("args", "A local address book cannot be connected.");
						return auth.start(account, input, ctx);
					},
					finishSignIn: ({ source, attempt }, ctx) =>
						change(source, ctx, async (old) => {
							if (!old) throw new BookError("A local address book cannot be connected.");
							return saveCloud(database.value, thing, await auth.finish(old, attempt, ctx), ctx, old);
						}),
					refresh: ({ source }, ctx) =>
						change(source, ctx, async (account) => {
							if (!account) throw new BookError("This is a local address book.");
							if (account.provider === "carddav") {
								const { book, entries } = await withDav(account, ctx, (client) =>
									client.snapshot(account.book.id, database.value.remoteSnapshot(), account),
								);
								database.value.replace({ ...account, book }, entries);
								return { count: entries.length };
							}
							const entries = await (await remote(account, ctx)).list();
							database.value.replace(account, entries);
							return { count: entries.length };
						}),
					updatePassword: ({ source, password }, ctx) =>
						change(source, ctx, async (account) => {
							if (account?.provider !== "carddav") throw new BookError("Not a CardDAV address book.");
							return saveDav(
								database.value,
								thing,
								{ user: account.email, password, dav: account.dav },
								account.book.id,
								ctx,
								account,
							);
						}),
					convertLocal: ({ source }, ctx) =>
						change(source, ctx, async (account) => {
							if (!account) throw new BookError("This is a local address book.");
							await retire(account.token, ctx);
							database.value.convertLocal();
							return {};
						}),
				};
			},
		});
	});
}
export default serverAt();
