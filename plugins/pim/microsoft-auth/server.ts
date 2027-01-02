import { callerKeyOf, contribute, defineFacet, type ThingId, uuidv7 } from "@earendil-works/pi-roam/v1";
import { Gives, ThingBlocks } from "@earendil-works/pi-roam/v1/server";
import { Secrets, withSecret } from "@earendil-works/pi-roam/v1/server/secrets";
import {
	type Authorizer,
	type Backend,
	type Binding,
	type Context,
	MicrosoftOAuth,
	type Pin,
	type Purpose,
	type Result,
} from "./contract.server.ts";
import { Registration } from "./contract.ts";
import { grant, MicrosoftProblem, renew } from "./oauth.ts";
import { authPlugin } from "./plugin.ts";
import { Store, serveStore } from "./store.ts";

const denied = () =>
	new MicrosoftProblem(
		"Microsoft registration unavailable. Check the registration and the connecting person’s permissions.",
	);
const changed = () => new MicrosoftProblem("This Microsoft registration changed. Try again.");
const consumers = {
	imap: "catherder.imap-mailboxes.mailbox",
	"imap-smtp": "catherder.imap-mailboxes.mailbox",
	"outlook-calendar": "catherder.calendar.calendar",
	"outlook-contacts": "catherder.contacts.book",
} satisfies Record<Purpose, string>;

// Always evaluate the original person's rights in the consumer workspace, including for background renewals.
async function authorized({ workspace, person, consumer }: Authorizer, ctx: Context, purpose?: Purpose) {
	const { answers } = await ctx.get(Gives, { workspace, callerKey: callerKeyOf({ kind: "person", person }) });
	// Before Make there is no address book to manage. A draft can never renew.
	if (consumer === `make:catherder.contacts.book:${workspace}` && (!purpose || purpose === "outlook-contacts")) {
		if (!answers.value[workspace]?.makes?.some((kind) => kind === "catherder.contacts.book")) throw denied();
		return answers;
	}
	const account = answers.value[consumer];
	if (
		!account?.ticks.includes("manage") ||
		(purpose && account.kind !== consumers[purpose]) ||
		(await ctx.get(ThingBlocks, { thing: consumer, kind: account.kind })).judged.value.block
	)
		throw denied();
	return answers;
}
async function entryFor(by: Authorizer, registration: ThingId, purpose: Purpose, ctx: Context) {
	if (!registration) throw new MicrosoftProblem("Choose a Microsoft app registration and sign in again.");
	const answers = await authorized(by, ctx, purpose);
	const block = await ctx.get(ThingBlocks, { thing: registration, kind: Registration.name });
	const entry = (await ctx.get(Store, {})).entries.value[registration];
	const answer = answers.value[registration];
	if (!entry || answer?.kind !== Registration.name || !answer.ticks.includes("use") || block.judged.value.block)
		throw denied();
	return entry;
}
async function check(binding: Binding, ctx: Context) {
	const entry = await entryFor(binding.by, binding.registration, binding.purpose, ctx);
	if (binding.client !== entry.clientId) throw changed();
	return entry;
}
async function pinned({ binding, revision }: Pin, ctx: Context) {
	const entry = await check(binding, ctx);
	if (entry.revision !== revision) throw changed();
	return entry;
}
async function client(pin: Pin, ctx: Context) {
	const { clientId: id, token } = await pinned(pin, ctx);
	const secret = await withSecret(
		await ctx.get(Secrets, {}),
		{ thing: pin.binding.registration, token },
		(bytes) => new TextDecoder().decode(bytes),
		ctx,
	);
	return { id, secret };
}
async function safely<T>(work: () => Promise<T>): Promise<Result<T>> {
	try {
		return { ok: true, value: await work() };
	} catch (e) {
		return {
			ok: false,
			message: e instanceof MicrosoftProblem ? e.message : "Microsoft sign-in is unavailable. Try again later.",
		};
	}
}
function backend(lifetime: AbortSignal): Backend {
	return {
		generation: uuidv7(),
		choices: (by, ctx) =>
			safely(async () => {
				const answers = await authorized(by, ctx);
				const entries = (await ctx.get(Store, {})).entries.value;
				const choices = [];
				for (const [key, answer] of Object.entries(answers.value)) {
					const id = key as ThingId;
					if (answer.kind !== Registration.name || !answer.ticks.includes("use") || !entries[id]) continue;
					if ((await ctx.get(ThingBlocks, { thing: id, kind: Registration.name })).judged.value.block) continue;
					choices.push({ id, name: answer.name, clientId: entries[id].clientId });
				}
				return choices.sort((a, b) => a.name.localeCompare(b.name));
			}),
		bind: (by, registration, purpose, ctx) =>
			safely(async () => {
				const { clientId: client, revision } = await entryFor(by, registration, purpose, ctx);
				return { binding: { by, registration, purpose, client }, revision };
			}),
		check: (binding, ctx) => safely(async () => ({ binding, revision: (await check(binding, ctx)).revision })),
		signIn: (pin, email, interaction, ctx) =>
			safely(async () => {
				if (!email) throw new MicrosoftProblem("Enter your Microsoft sign-in address.");
				const signal = AbortSignal.any([lifetime, interaction.signal]);
				const result = await grant(await client(pin, ctx), email, { ...interaction, signal }, pin.binding.purpose);
				await pinned(pin, ctx);
				signal.throwIfAborted();
				return result;
			}),
		renew: (pin, refresh, ctx) =>
			safely(async () => {
				if (pin.binding.by.consumer.startsWith("make:")) throw denied();
				const signal = ctx.abortSignal ? AbortSignal.any([lifetime, ctx.abortSignal]) : lifetime;
				// The consumer saves any replacement refresh token, then checks the pin before using access.
				return renew(await client(pin, ctx), refresh, signal, pin.binding.purpose);
			}),
	};
}
export default defineFacet((host) => {
	serveStore(host);
	host.serve(MicrosoftOAuth, { compose: (entries) => new Map(entries.map(({ plugin, value }) => [plugin, value])) });
	contribute(host, authPlugin.id("provider"), (self) => {
		const lifetime = new AbortController();
		self.open(
			async () => {},
			() => lifetime.abort(),
		);
		self.contribute(MicrosoftOAuth, backend(lifetime.signal));
	});
});
