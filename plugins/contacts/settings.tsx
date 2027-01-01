import type { ThingId } from "@earendil-works/pi-roam/v1";
import { type AttemptId, flowOf } from "@earendil-works/pi-roam/v1/auth";
import {
	ChoiceRow,
	ErrorLine,
	type Owned,
	RowList,
	RowNote,
	type ThingSettingsProps,
	useAction,
	useLinks,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { SignInForm, SignInResume } from "@earendil-works/pi-roam/v1/web/auth";
import { useEffect, useState } from "react";
import s from "./contacts.module.css";
import { type AccountStatus, Book, type Cloud, Contacts, type Page } from "./contract.ts";
import { type DavAction, DavForm, UpdatePassword } from "./dav-form.tsx";
import { messages } from "./messages.ts";

export function providerName({ provider }: Pick<AccountStatus, "provider">) {
	return { local: "", google: "Google Contacts", outlook: "Outlook", carddav: "CardDAV" }[provider];
}

function accountLabel(page: AccountStatus) {
	if (page.provider === "local") return "Local address book";
	return [providerName(page), page.email, page.bookName, page.readOnly && "Read-only"].filter(Boolean).join(" · ");
}

type Face = ThingSettingsProps<typeof Book, ["revision"]>;
type Manage = NonNullable<Face["held"]["can"]["manage"]>;
type ConnectProps = Pick<Face, "held" | "thing"> & {
	page: AccountStatus;
	busy: boolean;
	finish: (attempt: AttemptId) => void;
	dav: DavAction;
	clear: () => void;
};

export function Settings({
	close,
	convert,
	download,
	upload,
	...props
}: ConnectProps & {
	page: Page;
	close: () => void;
	convert: () => void;
	download: () => void;
	upload: () => void;
}) {
	const { page, held, busy, clear } = props;
	const connected = page.provider !== "local";
	const manage = connected && held.can.manage;
	const [panel, show] = useState<"credentials" | "convert">();
	function change(next?: typeof panel) {
		clear();
		show(next === panel ? undefined : next);
	}
	return (
		<div className={s.settings}>
			<div className={s.actions}>
				<h2>Address book settings</h2>
				<span className={s.spacer} />
				<button type="button" disabled={busy} onClick={close}>
					Done
				</button>
			</div>
			<section>
				<strong>{accountLabel(page)}</strong>
				{page.dav && <small>{page.dav.server}</small>}
				<p>
					{connected ? `Last sync: ${new Date(page.synced).toLocaleString()}` : "Stored on this Pi without sync."}
				</p>
				<div className={s.actions}>
					{manage && (
						<button
							type="button"
							disabled={busy}
							aria-expanded={panel === "credentials"}
							onClick={() => change("credentials")}
						>
							Update credentials
						</button>
					)}
					{!connected && held.can.edit && (
						<button type="button" disabled={busy} onClick={upload}>
							Import vCard…
						</button>
					)}
					<button type="button" disabled={busy || !page.total} onClick={download}>
						Export all (.vcf)
					</button>
					{manage && (
						<button
							type="button"
							disabled={busy}
							aria-expanded={panel === "convert"}
							onClick={() => change("convert")}
						>
							Convert to local…
						</button>
					)}
				</div>
				{manage && panel === "credentials" && <Connection {...props} />}
				{manage && panel === "convert" && (
					<div className={s.confirm}>
						<strong>Convert to a local address book?</strong>
						<p>
							Pi keeps the downloaded contacts, groups and favorites. Sync stops and Pi forgets the saved{" "}
							{page.provider === "carddav" ? "password" : "sign-in"}. Contacts on the server stay unchanged.
						</p>
						This cannot be undone. To sync again, create a new address book.
						<div className={s.actions}>
							<button type="button" disabled={busy} onClick={() => change()}>
								Cancel
							</button>
							<button type="button" disabled={busy} className={s.danger} onClick={convert}>
								Convert to local
							</button>
						</div>
					</div>
				)}
			</section>
		</div>
	);
}

// Only a book made with an earlier version can still need a sign-in after creation.
export function Setup({
	problem,
	inline,
	label,
	...props
}: ConnectProps & { problem: string; inline?: boolean; label?: string }) {
	const { t } = useMessages(messages);
	const { held, busy, page } = props;
	if (!page.setup) return null;
	return (
		<section className={inline ? `${s.shell} ${s.inline}` : s.shell} aria-label="Set up address book">
			<div className={s.settings}>
				<h2>Connect {providerName({ provider: page.setup })}</h2>
				{label && <small>{label}</small>}
				{held.can.manage ? (
					<section>
						<p>{t("sharing")}</p>
						<Connection {...props} />
						{problem ? <ErrorLine text={problem} /> : busy && <output>Working…</output>}
					</section>
				) : (
					<p>An administrator needs to finish setting up this address book.</p>
				)}
			</div>
		</section>
	);
}

function Connection({ held, thing, page, finish, busy, dav, clear }: ConnectProps) {
	const { manage } = held.can;
	const provider = page.setup || page.provider;
	if (!manage || provider === "local") return null;
	return (
		<fieldset disabled={busy}>
			{page.provider === "carddav" ? (
				<UpdatePassword {...dav} manage={manage} source={page.source} />
			) : provider === "carddav" ? (
				<DavForm {...dav} manage={manage} source={page.source} />
			) : (
				<CloudSignIn auth={manage} email={page.email} {...{ thing, provider, finish, clear }} />
			)}
		</fieldset>
	);
}

// The draft and an existing book have the same sign-in methods. Only the recipient of the attempt differs.
export function CloudSignIn({
	auth,
	thing,
	provider,
	email = "",
	finish,
	clear,
}: Pick<ConnectProps, "finish" | "clear"> & {
	thing: ThingId;
	auth: Owned & Pick<Manage, "registrations" | "startSignIn">;
	provider: Cloud;
	email?: string;
}) {
	const [user, input] = useState(email);
	const [selected, select] = useState("");
	const [apps, received] = useState<{ choices: { id: string; name: string }[]; error: string }>();
	const { overlap } = useAction(auth);
	useEffect(() => {
		if (provider !== "google") return;
		let mounted = true;
		void overlap((ctx) => auth.registrations({}, ctx)).then((r) => {
			if (mounted) received(r.kind === "done" ? r.value : { choices: [], error: r.error });
		});
		return () => {
			mounted = false;
		};
	}, [auth, overlap, provider]);
	const single = apps?.choices.length === 1 ? apps.choices[0] : undefined;
	const registration = single?.id ?? selected;
	const ready = provider === "google" ? !!registration : /^[^\s@"\\]+@[^\s@"\\]+$/.test(user.trim());
	const name = provider === "google" ? "Google" : "Microsoft";
	return (
		<>
			{email && provider === "google" && <small>Sign in again as {email}.</small>}
			{provider === "google" &&
				(apps && apps.choices.length > 1 ? (
					<label>
						Google application
						<select
							value={registration}
							onChange={(e) => {
								clear();
								select(e.target.value);
							}}
						>
							<option disabled value="">
								Choose an application
							</option>
							{apps.choices.map((c) => (
								<option value={c.id} key={c.id}>
									{c.name || c.id}
								</option>
							))}
						</select>
					</label>
				) : (
					<small>
						Google application:{" "}
						{single ? single.name || single.id : apps ? apps.error || "No applications available" : "Loading…"}
					</small>
				))}
			{provider === "outlook" && (
				<>
					<label>
						Microsoft sign-in email
						<input
							type="email"
							autoComplete="username"
							placeholder="you@outlook.com"
							value={user}
							readOnly={!!email}
							onChange={(e) => {
								clear();
								input(e.target.value);
							}}
							maxLength={320}
						/>
					</label>
					<small>Uses Microsoft Mail sign-in in Global Settings and separate Contacts.ReadWrite consent.</small>
				</>
			)}
			{ready && (
				<SignInResume value="started-here">
					<SignInForm
						key={`${provider}-${registration}-${user}`}
						flow={flowOf(Book)}
						methods={[provider]}
						name={name}
						label={`Sign in with ${name}`}
						forThing={{
							thing,
							target: provider,
							start: (_, ctx) =>
								auth.startSignIn(
									{
										provider,
										email: provider === "outlook" ? user.trim() : "",
										registration: provider === "google" ? registration : "",
									},
									ctx,
								),
						}}
						onDone={finish}
						onUndone={clear}
					/>
				</SignInResume>
			)}
		</>
	);
}

// + New in workspace Settings lands on the Settings face rather than opening the main view.
// Read only the account summary here, never a page of contacts.
export function AccountSettings({ held, thing, workspace, readOnly }: Face) {
	const links = useLinks();
	const { read, manage } = held.can;
	const { run, pending, overlap } = useAction(held);
	const [page, setPage] = useState<AccountStatus>();
	const [problem, fail] = useState("");
	const revision = held.data.revision;
	// biome-ignore lint/correctness/useExhaustiveDependencies: Other holders can finish setup or convert to local.
	useEffect(() => {
		if (!read) return;
		let live = true;
		void overlap((ctx) => read.accountStatus({}, ctx)).then((r) => {
			if (!live) return;
			if (r.kind === "done") setPage(r.value);
			else fail(r.error);
		});
		return () => {
			live = false;
		};
	}, [read, revision, overlap, thing]);
	if (!read) return null;
	if (!page) return problem ? <ErrorLine text={problem} /> : <RowNote>Loading…</RowNote>;
	const open = () => links.open({ kind: "thing", workspace, thing }, { kind: "view", view: Contacts });
	if (!page.setup)
		return (
			<RowList>
				<ChoiceRow
					Icon={undefined}
					data={{ "data-open-contacts": "" }}
					name="Open address book"
					description={accountLabel(page)}
					onChoose={open}
				/>
			</RowList>
		);
	if (readOnly || !manage) return <RowNote>An administrator needs to finish setting up this address book.</RowNote>;
	const { source } = page;
	async function complete(attempt: AttemptId) {
		if (!manage) return;
		fail("");

		const result = await run((ctx) => manage.finishSignIn({ source, attempt }, ctx));
		if (result.kind === "busy") return;
		if (result.kind === "failed") return fail(result.error);
		if (result.value.error) return fail(result.value.error);
		open();
	}
	return (
		<Setup
			key={source}
			inline
			{...{ held, thing, page, problem }}
			busy={pending}
			clear={() => fail("")}
			dav={{ run, done: open }}
			finish={complete}
		/>
	);
}
