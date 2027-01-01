import assert from "node:assert/strict";
import { BACKGROUND_CONTEXT as context, type Implementation } from "@earendil-works/pi-roam/v1";
import { flowOf } from "@earendil-works/pi-roam/v1/auth";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import { pageStandIns, standIn, standInValue } from "@earendil-works/pi-roam/v1/testing/page";
import { componentOf, PageView, usePageView } from "@earendil-works/pi-roam/v1/web";
import { SignInForm } from "@earendil-works/pi-roam/v1/web/auth";
import { within } from "@testing-library/dom";
import { type Draft, type DraftState, Mailbox, Reader, type Status } from "../contract.ts";
import web from "../web.tsx";

export const pi = ids.workspace("pi");
export const id = ids.thing("test", Mailbox);
export function Page() {
	return <PageView current page={usePageView()} />;
}

export function mailStatus(overrides: Partial<Status> = {}): Status {
	return {
		app: id,
		microsoft: false,
		clientReady: false,
		organizing: false,
		trashFolder: "",
		changes: [],
		revision: 0,
		host: "example.invalid",
		port: 993,
		user: "mail@example.invalid",
		minutes: 0,
		phase: "",
		last: "2026-01-01T00:00:00Z",
		attempt: "",
		error: "",
		available: true,
		...overrides,
	};
}

// Keep stand-ins exhaustive: each test supplies only the calls it expects.
async function unexpected(): Promise<never> {
	throw new Error("Unexpected mailbox operation");
}
type Methods = Omit<Implementation<typeof Mailbox.contract>, "name" | "ready">;
export function mailPage(ticks: string[], methods: Partial<Methods> & Pick<Methods, "status">, origin = "") {
	const ready = standInValue(true);
	return pageStandIns(
		{
			tree: {
				workspace: pi,
				kind: ids.kind("pi.things.pi"),
				name: "Root",
				things: [{ thing: id, kind: Mailbox.name, name: "Mail", ticks }],
			},
			serve: [
				standIn(Mailbox, ({ self }) => ({
					ready: () => ready.watch(self),
					folders: unexpected,
					list: unexpected,
					run: unexpected,
					openMail: unexpected,
					replyReferences: unexpected,
					download: unexpected,
					configure: unexpected,
					refresh: unexpected,
					googleRegistrations: unexpected,
					startSignIn: unexpected,
					finishSignIn: unexpected,
					setOrganizing: unexpected,
					create_folder: unexpected,
					move_folder: unexpected,
					move: unexpected,
					mark_read: unexpected,
					trash: unexpected,
					setSending: unexpected,
					testSending: unexpected,
					sendDraft: unexpected,
					retryFiling: unexpected,
					setDrafts: unexpected,
					listDrafts: unexpected,
					loadDraft: unexpected,
					saveDraft: unexpected,
					discardDraft: unexpected,
					shareDraft: unexpected,
					setAgentDrafts: unexpected,
					agentListDrafts: unexpected,
					agentGetDraft: unexpected,
					agentCreateDraft: unexpected,
					agentReplyDraft: unexpected,
					agentUpdateDraft: unexpected,
					...methods,
				})),
			],
			// Only attachment previews need Pi's file viewers and their registries.
			builtIns: methods.download
				? ["things", "layout", "transcript", "mentions", "preferences", "files"]
				: ["things", "layout"],
			facets: [{ name: "catherder.imap-mailboxes", facet: web }],
			components: [
				componentOf(SignInForm, ({ name, methods, flow, forThing, label, onDone }) => {
					assert.equal(flow, flowOf(Mailbox));
					assert.equal(forThing?.thing, id);
					const method = name === "Google" ? "google" : "oauth";
					assert.deepEqual(methods, [method]);
					if (name === "Google") assert.equal(forThing?.target, "google");
					else assert.match(forThing?.target ?? "", /^microsoft(-smtp)?$/);
					return (
						<button
							type="button"
							data-target={forThing?.target}
							onClick={async () => onDone(await forThing!.start(method, context))}
						>
							{label}
						</button>
					);
				}),
			],
			address: `${origin}/w/${pi}/t/${id}?view=${Reader}`,
		},
		context,
	);
}

export function draftFixture() {
	const drafts = new Map<string, { revision: number; draft: Draft }>();
	const state = {
		sync: undefined as DraftState | undefined,
		agents: false,
		sending: false,
		sends: [] as Draft[],
		outcome: "filed" as "rejected" | "filed" | "unknown" | "accepted",
		smtp: undefined as Promise<void> | undefined,
		filed: 0,
		version: 0,
		shared: new Set<string>(),
		error: "",
		saved: 0,
		loads: 0,
		wait: undefined as Promise<void> | undefined,
	};
	const api = {
		listDrafts: async () => ({
			drafts: Array.from(drafts, ([id, { revision, draft }]) => ({
				id,
				revision,
				shared: state.shared.has(id) || undefined,
				updated: 1000,
				state: state.sync,
				subject: draft.subject,
				to: draft.to,
			})),
			error: "",
		}),
		loadDraft: async ({ id }: { id: string }) => {
			state.loads++;
			return drafts.has(id)
				? { ...drafts.get(id)!, shared: state.shared.has(id) || undefined, state: state.sync, error: "" }
				: { revision: 0, error: "Draft not found." };
		},
		saveDraft: async ({ id, draft, revision }: { id: string; revision: number; draft: Draft }) => {
			state.saved++;
			await state.wait;
			if (state.error) return { error: state.error, revision };
			if (revision !== (drafts.get(id)?.revision ?? 0)) return { error: "Draft changed elsewhere.", revision };
			drafts.set(id, { draft, revision: revision + 1 });
			return { revision: revision + 1, shared: state.shared.has(id) || undefined, state: state.sync, error: "" };
		},
		shareDraft: async ({ id, revision, shared }: { id: string; revision: number; shared: boolean }) => {
			assert.equal(revision, drafts.get(id)?.revision);
			assert.ok(state.agents);
			if (shared) state.shared.add(id);
			else state.shared.delete(id);
			state.version++;
			return { error: "" };
		},
		discardDraft: async ({ id, revision }: { id: string; revision: number }) => {
			assert.equal(revision, drafts.get(id)?.revision);
			drafts.delete(id);
			return { error: "" };
		},
	};
	return { api, drafts, state };
}
export async function editablePage({
	local = draftFixture(),
	draftFolder,
	syncEnabled = false,
	size = 4,
}: {
	local?: ReturnType<typeof draftFixture>;
	draftFolder?: string;
	syncEnabled?: boolean;
	size?: number;
} = {}) {
	let revision = 0;
	let inbox = Array.from({ length: size }, (_, i) => `Item ${i + 1}`);
	let names = ["Inbox", "Sent", "Work", "Work/Reports", "Travel", "Trash"];
	if (draftFolder) names.push(draftFolder);
	const moves: { from: string; parent: string }[] = [];
	const seen: string[] = [];
	const calls: { from: string; to: string; messages: string[] }[] = [];
	const page = await mailPage(
		local.state.sending ? ["read", "organize", "compose", "send"] : ["read", "organize", "compose"],
		{
			status: async () =>
				mailStatus({
					agentDrafts: local.state.agents,
					sending: local.state.sending ? { host: "smtp.example.org", port: 587, sentFolder: "Sent" } : undefined,
					draftVersion: local.state.version,
					draftFolder: syncEnabled ? draftFolder : undefined,
					organizing: true,
					trashFolder: "Trash",
					revision,
				}),
			move_folder: async (args) => {
				moves.push(args);
				const to = `${args.parent}/${args.from.split("/").at(-1)}`;
				names = names.map((n) => (n === args.from ? to : n));
				revision++;
				return { error: "", to };
			},
			mark_read: async ({ messages }) => {
				seen.push(...messages);
				return { changed: messages.length, failed: [], pending: 1, error: "" };
			},
			create_folder: async ({ folder }) => {
				names.push(folder);
				revision++;
				return { changed: 1, failed: [], pending: 1, error: "" };
			},
			sendDraft: async ({ id, revision }) => {
				const { drafts, state } = local;
				const saved = drafts.get(id)!;
				assert.equal(saved.revision, revision);
				state.sends.push(saved.draft);
				await state.smtp;
				if (state.outcome === "filed") drafts.delete(id);
				return { outcome: state.outcome, error: state.outcome === "filed" ? "" : "Simulated problem." };
			},
			retryFiling: async ({ id, revision }) => {
				assert.equal(local.drafts.get(id)?.revision, revision);
				local.drafts.delete(id);
				local.state.filed++;
				return { outcome: "filed" as const, error: "" };
			},
			...local.api,
			replyReferences: async () => ({ references: [], error: "" }),
			openMail: async ({ id }) => ({
				error: "",
				letters: [
					{
						id,
						unread: true,
						date: 1,
						subject: "Reading",
						from: "Sender",
						to: "Me",
						cc: "",
						plain: `Body ${id}`,
						html:
							id === "Item 4"
								? `<table><tr><td><table><tr><td>&nbsp;</td></tr></table>
                                        <h2>Header</h2><p><strong>Bold</strong><span style="font-style:italic">Styled</span></p><ul><li>One</li></ul><table><tr><th>Qty</th><td>12</td></tr></table><a href="https://example.org/">Link</a><a href="javascript:alert(1)">Bad</a><script>ignore()</script><img src="https://evil.invalid/"></td></tr></table>`
								: "",
						files: [],
					},
				],
			}),
			folders: async () => ({
				error: "",
				folders: names.map((name) => ({ name, unread: 0, total: 0 })),
			}),
			list: async ({ offset }) => ({
				error: "",
				more: inbox.length > offset + 40,
				total: inbox.length,
				rows: inbox.slice(offset, offset + 40).map((id) => ({
					id,
					date: 1,
					subject: id,
					from: "Sender",
					count: 1,
					unread: false,
					attachment: false,
				})),
			}),
			move: async (args) => {
				calls.push(args);
				inbox = inbox.filter((i) => !args.messages.includes(i));
				revision++;
				return { changed: args.messages.length, failed: [], pending: 1, error: "" };
			},
		},
	);
	return { page, calls, moves, seen, ...local };
}
export function activePane() {
	const pane = document.querySelector<HTMLElement>("[data-pane-element]:not([data-pane-kept])");
	assert.ok(pane);
	return within(pane);
}
