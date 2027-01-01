import { type AttemptId, flowOf } from "@earendil-works/pi-roam/v1/auth";
import {
	ChoiceRow,
	ErrorLine,
	RowList,
	RowNote,
	type ThingSettingsProps,
	useAction,
	useLinks,
} from "@earendil-works/pi-roam/v1/web";
import { SignInForm, SignInResume } from "@earendil-works/pi-roam/v1/web/auth";
import { useEffect, useState } from "react";
import s from "./calendar.module.css";
import { type AccountStatus, Calendar, type Cloud, type Page, Planner } from "./contract.ts";
import { ZonePicker } from "./editor.tsx";
import { yearAround } from "./layout.ts";
import { clock } from "./model.ts";
import type { Props } from "./web.tsx";

export function Settings({
	held,
	thing,
	page,
	close,
	disconnect,
	finish,
	busy,
	download,
	upload,
	zone,
	setZone,
}: Pick<Props, "thing" | "held"> & {
	page: Page;
	close: () => void;
	disconnect: () => void;
	finish: (attempt: AttemptId) => void;
	busy: boolean;
	download: () => void;
	upload: () => void;
	zone: string;
	setZone: (zone: string) => void;
}) {
	const connected = page.provider !== "local";
	const provider = page.provider;
	const manage = held.can.manage;
	const [ask, confirm] = useState(false);
	const name = provider === "google" ? "Google" : "Microsoft";
	return (
		<div className={s.settings}>
			<div className={s.actions}>
				<h2>Calendar settings</h2>
				<span className={s.spacer} />
				<button type="button" disabled={busy} onClick={close}>
					Done
				</button>
			</div>
			<section>
				<ZonePicker value={zone} change={setZone} label="Display time zone" />
				<small>For this view. All-day appointments stay on the same dates.</small>
			</section>
			<section>
				<strong>
					{connected
						? `${provider === "google" ? "Google Calendar" : "Outlook"} · ${page.email}`
						: "Local calendar"}
				</strong>
				<p>
					{connected
						? `Last sync: ${new Date(page.synced).toLocaleString()}. Cached from ${page.from} until ${page.to} (exclusive). Sync replaces the cache with 12 months around the selected date. Disconnecting clears this local copy, not your events at ${name}.`
						: "Stored on this Pi. No sign-in or cloud sync required."}
				</p>
				<div className={s.actions}>
					{!connected && held.can.edit && (
						<button type="button" disabled={busy} onClick={upload}>
							Import iCalendar…
						</button>
					)}
					<button type="button" disabled={busy || !page.total} onClick={download}>
						{connected ? "Export cached events (.ics)" : "Export all (.ics)"}
					</button>
				</div>
				{connected &&
					manage &&
					(ask ? (
						<div className={s.confirm}>
							Clear all cached events and forget this sign-in?
							<div className={s.actions}>
								<button type="button" disabled={busy} onClick={() => confirm(false)}>
									Cancel
								</button>
								<button type="button" disabled={busy} className={s.danger} onClick={disconnect}>
									Disconnect and clear
								</button>
							</div>
						</div>
					) : (
						<button type="button" disabled={busy} onClick={() => confirm(true)}>
							Disconnect…
						</button>
					))}
			</section>
			{manage && (
				<section>
					<strong>{connected ? "Reconnect account" : "Connect an account"}</strong>
					<Connection {...{ held, thing, page, finish, busy }} />
				</section>
			)}
		</div>
	);
}

type Face = ThingSettingsProps<typeof Calendar, ["revision"]>;
type ConnectProps = Pick<Face, "held" | "thing"> & {
	page: AccountStatus;
	busy: boolean;
	finish: (attempt: AttemptId) => void;
	clear?: () => void;
};

// First run shows just the selected sign-in, not import/export or controls for an existing local account.
export function Setup({
	problem,
	local,
	inline,
	label,
	...props
}: ConnectProps & { problem: string; local: () => void; inline?: boolean; label?: string }) {
	const { held, busy } = props;
	return (
		<section className={inline ? `${s.shell} ${s.inline}` : s.shell} aria-label="Set up calendar">
			<div className={s.settings}>
				<h2>Connect a calendar</h2>
				{label && <small>{label}</small>}
				{held.can.manage ? (
					<>
						<section>
							<Connection {...props} />
							{problem ? (
								<p role="alert" className={s.danger}>
									{problem}
								</p>
							) : (
								busy && <output>Working…</output>
							)}
						</section>
						<section>
							<button type="button" data-local-instead="" disabled={busy} onClick={local}>
								Use a local calendar instead
							</button>
						</section>
					</>
				) : (
					<p>An administrator needs to finish setting up this calendar.</p>
				)}
			</div>
		</section>
	);
}
function Connection({ held, thing, page, finish, busy, clear }: ConnectProps) {
	const connected = page.provider !== "local";
	const [provider, pick] = useState<Cloud>(page.setup || (page.provider === "local" ? "google" : page.provider));
	const [user, input] = useState(page.email);
	const [selected, select] = useState("");

	const [apps, received] = useState<{ choices: { id: string; name: string }[]; error: string }>();
	const manage = held.can.manage;
	const { overlap } = useAction(held);
	const available = manage && (connected || !page.total);
	useEffect(() => {
		if (!available || provider !== "google") return;
		let mounted = true;
		void overlap((ctx) => manage.registrations({}, ctx)).then((r) => {
			if (mounted) received(r.kind === "done" ? r.value : { choices: [], error: r.error });
		});
		return () => {
			mounted = false;
		};
	}, [available, manage, overlap, provider]);
	const registration = selected
		? apps?.choices.some((app) => app.id === selected)
			? selected
			: ""
		: apps?.choices.length === 1
			? (apps.choices[0]?.id ?? "")
			: "";
	const ready = provider === "google" ? !!registration : /^[^\s@"\\]+@[^\s@"\\]+$/.test(user.trim());
	const name = provider === "google" ? "Google" : "Microsoft";
	return (
		<>
			{!available ? (
				<p>To avoid uploading local events, create another empty calendar for Google or Outlook.</p>
			) : (
				<>
					<p>
						Viewers can read and export the local copy, including private events. Editors can change and delete
						appointments in the connected primary calendar. Meetings and recurring events are read-only here. Only
						connect in a trusted place.
					</p>
					<fieldset disabled={busy}>
						{!connected && (
							<label>
								Account type
								<select
									value={provider}
									onChange={(e) => {
										clear?.();
										pick(e.target.value as Cloud);
									}}
								>
									<option value="google">Google Calendar</option>
									<option value="outlook">Microsoft 365 / Outlook.com</option>
								</select>
							</label>
						)}
						{provider === "google" ? (
							<>
								<label>
									Google application
									<select
										disabled={!apps?.choices.length}
										value={registration}
										onChange={(e) => select(e.target.value)}
									>
										{!registration && (
											<option disabled value="">
												{apps
													? apps.choices.length
														? "Choose an application"
														: "No applications available"
													: "Loading…"}
											</option>
										)}
										{apps?.choices.map((c) => (
											<option value={c.id} key={c.id}>
												{c.name || c.id}
											</option>
										))}
									</select>
								</label>
								<small>
									{apps?.error || "Use a Google app registration for people with the Calendar API enabled."}
								</small>
							</>
						) : (
							<>
								<label>
									Microsoft sign-in email
									<input
										type="email"
										autoComplete="username"
										placeholder="you@outlook.com"
										value={user}
										onChange={(e) => input(e.target.value)}
										maxLength={320}
									/>
								</label>
								<small>
									Uses Microsoft Mail sign-in in Global Settings and separate Calendars.ReadWrite consent.
								</small>
							</>
						)}
						{ready && (
							<SignInResume value="started-here">
								<SignInForm
									key={`${provider}-${registration}-${user}`}
									flow={flowOf(Calendar)}
									methods={[provider]}
									name={name}
									label={`Sign in with ${name}`}
									forThing={{
										thing,
										target: provider,
										start: (_, ctx) =>
											manage.startSignIn(
												{
													provider,
													email: provider === "outlook" ? user.trim() : "",
													registration: provider === "google" ? registration : "",
												},
												ctx,
											),
									}}
									onDone={finish}
								/>
							</SignInResume>
						)}
					</fieldset>
				</>
			)}
		</>
	);
}

// + New in workspace Settings lands on the Settings face rather than opening the main view.
// Read only the account summary here, never an entire month or a page of contacts.
export function AccountSettings({ held, thing, workspace, readOnly }: Face) {
	const links = useLinks();
	const { read, manage } = held.can;
	const { run, pending, overlap } = useAction(held);
	const [page, setPage] = useState<AccountStatus>();
	const [problem, fail] = useState("");
	const revision = held.data.revision;
	// biome-ignore lint/correctness/useExhaustiveDependencies: Other holders can finish setup or disconnect.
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
	const open = () => links.open({ kind: "thing", workspace, thing }, { kind: "view", view: Planner });
	if (!page.setup)
		return (
			<RowList>
				<ChoiceRow
					Icon={undefined}
					data={{ "data-open-calendar": "" }}
					name="Open calendar"
					description={page.email || "Local calendar"}
					onChoose={open}
				/>
			</RowList>
		);
	if (readOnly || !manage) return <RowNote>An administrator needs to finish setting up this calendar.</RowNote>;
	const { source } = page;
	async function complete(attempt?: AttemptId) {
		if (!manage) return;
		fail("");
		const zone = clock.Now.timeZoneId();
		const result = await run((ctx) =>
			attempt
				? manage.finishSignIn(
						{ source, attempt, zone, ...yearAround(clock.Now.plainDateISO(zone).toString()) },
						ctx,
					)
				: manage.chooseLocal({ source }, ctx),
		);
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
			finish={complete}
			local={() => complete()}
		/>
	);
}
