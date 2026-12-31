import type { ThingId } from "@earendil-works/pi-roam/v1";
import { type AttemptId, flowOf } from "@earendil-works/pi-roam/v1/auth";
import { useAction } from "@earendil-works/pi-roam/v1/web";
import { SignInForm, SignInResume } from "@earendil-works/pi-roam/v1/web/auth";
import { useEffect, useId, useState } from "react";
import { Mailbox, type Status } from "./contract.ts";
import g from "./gmail-connect.module.css";
import s from "./mail.module.css";
import { googleAppPassword } from "./validation.ts";
import type { Held } from "./web.tsx";

type Props = { held: Held; thing: ThingId; status: Status };
type Registrations = Awaited<ReturnType<NonNullable<Held["can"]["manage"]>["googleRegistrations"]>>;

function GoogleSignIn({
	held,
	thing,
	status,
	minutes,
	onDone,
}: Props & { minutes: number | undefined; onDone: (attempt: AttemptId) => void }) {
	const manage = held.can.manage!;
	const { overlap } = useAction(held);
	const [list, setList] = useState<Registrations>();
	const [selected, select] = useState<string>();
	useEffect(() => {
		let active = true;
		void overlap((ctx) => manage.googleRegistrations({}, ctx)).then((r) => {
			if (active) setList(r.kind === "done" ? r.value : { available: false, choices: [], error: r.error });
		});
		return () => {
			active = false;
		};
	}, [manage, overlap]);
	const local = !!location.port && (location.hostname === "localhost" || location.hostname === "127.0.0.1");
	const choices = list?.available && !list.error ? list.choices.filter((choice) => choice.web || local) : [];
	// Never silently replace a saved registration, even if only one other choice remains.
	const registration = selected ?? status.registration ?? (choices.length === 1 ? choices[0].id : "");
	const current = choices.find(({ id }) => id === registration);
	const missing = !!status.registration && !choices.some(({ id }) => id === status.registration);
	const picker = (
		<label>
			Google application
			<select disabled={!choices.length} value={current?.id ?? ""} onChange={(e) => select(e.target.value)}>
				{!current && (
					<option disabled value="">
						{!list
							? "Loading applications…"
							: choices.length
								? "Choose an application"
								: "No applications available"}
					</option>
				)}
				{choices.map(({ id, name, clientId }) => (
					<option key={id} value={id}>
						{name || clientId}
						{name && choices.some((other) => other.id !== id && other.name === name) && ` · ${clientId}`}
					</option>
				))}
			</select>
		</label>
	);
	if (!list) return picker;
	if (!choices.length) {
		return (
			<>
				{picker}
				<output>
					{list.error ||
						(list.available && list.choices.length > 0
							? "This address needs a Web application. Desktop applications only work on localhost or 127.0.0.1 with a port."
							: "")}{" "}
					Ask your site admin to check Google app registrations in Settings
					{status.gmail ? "." : ", or choose Google app password instead."}
				</output>
			</>
		);
	}
	return (
		<>
			{picker}
			<small>
				{missing && "Your previous registration is unavailable. "}
				Your site admin manages registrations in Settings. If the app is in Google’s testing mode, reconnect after
				seven days.
			</small>
			<p>
				Google asks to read, compose, send and permanently delete mail. Organizing is off by default. Mail never
				sends messages. {status.gmail && "Use the same Google account. "}Keep this page open.
			</p>
			{current && minutes !== undefined && (
				<SignInResume value="started-here">
					<SignInForm
						key={JSON.stringify([registration, minutes])}
						name="Google"
						methods={["google"]}
						label={status.gmail ? "Reconnect with Google" : "Sign in with Google"}
						flow={flowOf(Mailbox)}
						forThing={{
							thing,
							target: "google",
							start: (method, ctx) => manage.startSignIn({ method, user: "", minutes, registration }, ctx),
						}}
						onDone={onDone}
					/>
				</SignInResume>
			)}
		</>
	);
}

export function GmailConnection({ held, thing, status, onDone }: Props & { onDone: () => void }) {
	const manage = held.can.manage;
	const action = useAction(held);
	const group = useId();
	const [method, choose] = useState<NonNullable<Status["gmail"]>>("oauth");
	const mode = status.gmail ?? method;
	const [interval, changeInterval] = useState(String(status.minutes));
	const [error, setError] = useState("");
	const minutes = Number(interval);
	const valid = !!interval && Number.isInteger(minutes) && minutes >= 0 && minutes <= 1440;
	if (!manage) return null;
	const save = async (user: string, password: string) => {
		const account = status.gmail
			? { host: status.host, port: status.port, user: status.user }
			: { host: "imap.gmail.com", port: 993, user };
		setError("");
		const r = await action.run((ctx) => manage.configure({ ...account, password, minutes }, ctx));
		if (r.kind === "done") {
			if (!r.value.error) onDone();
			else setError(password ? `${r.value.error} Enter the app password again to retry.` : r.value.error);
		}
	};
	const refresh = (
		<label>
			Refresh interval in minutes (0 for manual only)
			<input
				required
				type="number"
				min="0"
				max="1440"
				value={interval}
				onChange={(e) => changeInterval(e.target.value)}
			/>
		</label>
	);
	return (
		<fieldset className={s.accountFields} disabled={action.pending} onChange={() => setError("")}>
			{status.gmail ? (
				<strong>Gmail · {mode === "oauth" ? "Registered application" : "Google app password"}</strong>
			) : (
				<fieldset className={g.methods}>
					<legend>How to connect</legend>
					<label>
						<input type="radio" name={group} checked={mode === "oauth"} onChange={() => choose("oauth")} />
						<span>
							Registered application (recommended)
							<small>
								Your site admin must register the app in Google Cloud Console. You sign in on Google, so Pi
								never sees your password or passkey.
							</small>
						</span>
					</label>
					<label>
						<input type="radio" name={group} checked={mode === "password"} onChange={() => choose("password")} />
						<span>
							Google app password
							<small>Paste a special 16-character password from Google. No registration needed.</small>
						</span>
					</label>
				</fieldset>
			)}
			{mode === "password" ? (
				<form
					className={s.fields}
					onSubmit={async (e) => {
						e.preventDefault();
						const fields = e.currentTarget.elements;
						const field = fields.namedItem("password") as HTMLInputElement;
						const password = googleAppPassword(field.value);
						const keep = status.gmail && !field.value;
						field.value = "";
						if (!keep && !password) {
							setError("Enter the 16 letters from Google. Spaces are fine.");
							field.focus();
							return;
						}
						await save((fields.namedItem("user") as HTMLInputElement).value.trim(), password);
					}}
				>
					<label>
						Gmail address
						<input
							name="user"
							type="email"
							autoComplete="username"
							required
							readOnly={!!status.gmail}
							defaultValue={status.user}
							maxLength={320}
						/>
					</label>
					<p>
						<a
							className={g.link}
							href="https://myaccount.google.com/apppasswords"
							target="_blank"
							rel="noopener noreferrer"
						>
							Get a Google app password
						</a>
						. Name it “Pi Mail”, choose Create, then paste the code below. This requires 2-Step Verification and
						may be unavailable for your account. Never paste your normal Google password or a passkey.
					</p>
					<label>
						Google app password
						<input
							name="password"
							type="password"
							autoComplete="off"
							required={!status.gmail}
							placeholder={status.gmail ? "Leave blank to keep current app password" : "Spaces are fine"}
						/>
					</label>
					{refresh}
					<button type="submit" className={s.primary} disabled={!valid || !!status.phase}>
						{status.gmail ? "Save changes" : "Connect and sync"}
					</button>
				</form>
			) : (
				<>
					{refresh}
					{status.gmail && (
						<button type="button" disabled={!valid || !!status.phase} onClick={() => save(status.user, "")}>
							Save changes
						</button>
					)}
					<GoogleSignIn
						{...{ held, thing, status }}
						minutes={valid && !action.pending ? minutes : undefined}
						onDone={async (attempt) => {
							setError("");
							const r = await action.run((ctx) => manage.finishSignIn({ attempt }, ctx));
							if (r.kind === "done") {
								if (r.value.error) setError(r.value.error);
								else onDone();
							}
						}}
					/>
				</>
			)}
			{status.gmail && (
				<small>
					Permanently deleting this mailbox removes the local copy, not your mail at Google.{" "}
					{mode === "oauth"
						? "Revoking access is separate and may affect other apps in the same Google project."
						: "Revoke the app password separately in your Google account."}
				</small>
			)}
			{!valid && <small>Enter a whole number from 0 to 1440 minutes.</small>}
			{status.phase && <small>Wait for the current sync to finish before saving account changes.</small>}
			{action.pending && <small>Saving the mailbox and preparing to sync…</small>}
			{(error || action.error) && (
				<div className={s.failure} role="alert">
					{error || action.error}
				</div>
			)}
		</fieldset>
	);
}
