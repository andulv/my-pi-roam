import { PI_WORKSPACE, type ThingId } from "@earendil-works/pi-roam/v1";
import { flowOf } from "@earendil-works/pi-roam/v1/auth";
import { type ThingSettingsProps, useAction, useLinks, useWorkspace } from "@earendil-works/pi-roam/v1/web";
import { SignInForm, SignInResume } from "@earendil-works/pi-roam/v1/web/auth";
import { useState } from "react";
import { Mailbox, type MicrosoftApp, type Status } from "./contract.ts";
import s from "./mail.module.css";
import type { Held } from "./web.tsx";

export function Registration({ held, readOnly }: ThingSettingsProps<typeof MicrosoftApp, readonly ["client"]>) {
	const action = useAction(held);
	const manage = !readOnly && held.can.manage;
	const [result, setResult] = useState("");
	const id = held.data.client;
	return (
		<section className={s.registration}>
			<h2>Microsoft Mail sign-in</h2>
			<p>{id ? `Configured for application ${id}.` : "No Microsoft application configured yet."}</p>
			{manage && (
				<form
					className={s.form}
					onSubmit={async (event) => {
						event.preventDefault();
						const form = event.currentTarget;
						const data = new window.FormData(form);
						const id = String(data.get("id")).trim().toLowerCase();
						const secret = new TextEncoder().encode(String(data.get("secret")).trim());
						form.reset();
						setResult("");
						try {
							const r = await action.run((ctx) => manage.setClient({ id, secret }, ctx));
							if (r.kind === "done")
								setResult(r.value.error || "Saved in Pi Secrets. Open a Mailbox to sign in.");
						} finally {
							secret.fill(0);
						}
					}}
				>
					<p>Use one Microsoft Entra Web app for this Pi. Register this redirect URI:</p>
					<code>{location.origin}/x/pi.auth/callback</code>
					<p>
						Delegated permissions: openid, profile, email, offline_access and IMAP.AccessAsUser.All. No SMTP or
						Graph mail access is needed.
					</p>
					<label>
						Application (client) ID
						<input
							key={id}
							name="id"
							autoComplete="off"
							required
							defaultValue={id}
							minLength={36}
							maxLength={36}
						/>
					</label>
					<label>
						Client secret Value
						<input name="secret" type="password" required maxLength={1024} autoComplete="off" />
					</label>
					<small>
						Paste the secret Value, not its ID. Pi will not show it again. Changing the app ID requires
						reconnecting Microsoft mailboxes.
					</small>
					<button type="submit" disabled={action.pending}>
						{id ? "Update application" : "Save application"}
					</button>
					<output>{result || action.error}</output>
				</form>
			)}
		</section>
	);
}
function OpenRegistration({ app }: { app: ThingId }) {
	const links = useLinks();
	const place = useWorkspace(PI_WORKSPACE, ["info"]);
	const info = place.kind === "ready" ? place.held.data.info : undefined;
	return (
		<>
			<p>A Pi administrator must configure Microsoft Mail sign-in under Global → Settings → Things first.</p>
			{info?.present && app && (
				<button
					type="button"
					onClick={() =>
						links.open({ kind: "thing", workspace: info.workspace, thing: app }, { kind: "settings" })
					}
				>
					Open Microsoft Mail sign-in
				</button>
			)}
		</>
	);
}
export function MicrosoftConnection({
	held,
	thing,
	status,
	onDone,
}: {
	held: Held;
	thing: ThingId;
	status: Status;
	onDone: () => void;
}) {
	const manage = held.can.manage;
	const action = useAction(held);
	const [error, setError] = useState("");
	const [user, setUser] = useState(status.user);
	const [email, setEmail] = useState(status.email ?? "");
	const [interval, changeInterval] = useState(String(status.minutes));
	const minutes = Number(interval);
	const valid =
		!!interval &&
		Number.isInteger(minutes) &&
		minutes >= 0 &&
		minutes <= 1440 &&
		/^[^\s@]+@[^\s@]+$/.test(user.trim()) &&
		(!email.trim() || /^[^\s@]+@[^\s@]+$/.test(email.trim()));
	if (!manage) return null;
	if (!status.clientReady) return <OpenRegistration app={status.app} />;
	const fields = { user: user.trim(), email: email.trim(), minutes };
	const finish = (message: string) => {
		setError(message);
		if (!message) onDone();
	};
	return (
		<>
			<label>
				Microsoft sign-in address
				<input
					required
					readOnly={status.microsoft}
					autoComplete="username"
					type="email"
					maxLength={320}
					value={user}
					placeholder="you@outlook.com"
					onChange={(e) => setUser(e.target.value)}
				/>
			</label>
			<label>
				Display address (optional)
				<input
					type="email"
					value={email}
					maxLength={320}
					placeholder="If different from your sign-in address"
					onChange={(e) => setEmail(e.target.value)}
				/>
			</label>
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
			{status.microsoft && (
				<button
					type="button"
					disabled={!valid || action.pending || !!status.phase}
					onClick={async () => {
						const r = await action.run((ctx) =>
							manage.configure({ ...fields, host: status.host, port: status.port, password: "" }, ctx),
						);
						if (r.kind === "done") finish(r.value.error);
					}}
				>
					Save changes
				</button>
			)}
			<p>
				Microsoft grants full IMAP access. Mail uses it only to download messages and flags. It never sends mail or
				changes the server.
			</p>
			{valid ? (
				<SignInResume value="started-here">
					<SignInForm
						name="Microsoft"
						label={status.microsoft ? "Reconnect with Microsoft" : "Sign in with Microsoft"}
						flow={flowOf(Mailbox)}
						forThing={{
							thing,
							target: "microsoft",
							start: (method, ctx) => manage.startSignIn({ ...fields, method }, ctx),
						}}
						onDone={async (attempt) => {
							const r = await action.run((ctx) => manage.finishSignIn({ attempt }, ctx));
							if (r.kind === "done") finish(r.value.error);
						}}
					/>
				</SignInResume>
			) : (
				<small>Enter a valid address and refresh interval to sign in.</small>
			)}
			{(error || action.error) && (
				<div className={s.failure} role="alert">
					{error || action.error}
				</div>
			)}
		</>
	);
}
