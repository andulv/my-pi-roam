import { flowOf } from "@earendil-works/pi-roam/v1/auth";
import { type ThingSettingsProps, useAction } from "@earendil-works/pi-roam/v1/web";
import { SignInForm, SignInResume } from "@earendil-works/pi-roam/v1/web/auth";
import { useRef, useState } from "react";
import { MicrosoftApp } from "./contract.ts";
import s from "./mail.module.css";
import { guid, secretProblem } from "./validation.ts";

export function Callback() {
	return (
		<>
			<code>{location.origin}/x/pi.auth/callback</code>
			{location.hostname === "127.0.0.1" && (
				<small className={s.failure}>
					Using 127.0.0.1? If you registered localhost, reopen Pi at {`${location.protocol}//localhost`}
					{location.port ? `:${location.port}` : ""} before signing in.
				</small>
			)}
		</>
	);
}

export function Registration({ held, readOnly, thing }: ThingSettingsProps<typeof MicrosoftApp, readonly ["client"]>) {
	const manage = !readOnly && held.can.manage;
	const saved = held.data.client;
	const action = useAction(held);
	const [id, setId] = useState(saved);
	const [error, setError] = useState("");
	const [success, setSuccess] = useState(false);
	const [secretError, setSecretError] = useState("");
	const [present, setPresent] = useState(false);
	const [version, change] = useState(0);
	const [confirmed, confirm] = useState(false);
	const secretField = useRef<HTMLInputElement>(null);
	const app = id.trim().toLowerCase();
	const changed = !!saved && app !== saved && guid.test(app);
	const valid = guid.test(app) && present && !secretError && (!changed || confirmed);
	const reset = () => {
		setError("");
		setSuccess(false);
	};
	return (
		<section className={s.registration}>
			<h2>Microsoft Mail sign-in</h2>
			<p>{saved ? `Saved application: ${saved}` : "No application saved yet."}</p>
			{manage && (
				<div className={s.form}>
					<details open={!saved}>
						<summary>Microsoft Entra setup</summary>
						<p>Use a Web application for work, school and personal accounts. Register this exact redirect URI:</p>
						<Callback />
						<p>
							Delegated permissions: openid, profile, email, offline_access and IMAP.AccessAsUser.All. Add
							SMTP.Send only for optional sending. No Graph mail permissions are needed.
						</p>
					</details>
					<label>
						Application (client) ID
						<input
							name="id"
							autoComplete="off"
							required
							value={id}
							disabled={action.pending}
							aria-invalid={!!id && !guid.test(app)}
							onChange={(e) => {
								reset();
								setId(e.target.value);
								confirm(false);
							}}
						/>
					</label>
					{id && !guid.test(app) && (
						<small className={s.failure}>
							Enter the Application (client) ID from Entra → Overview. It has 36 characters including hyphens.
						</small>
					)}
					<label>
						Client secret Value
						<input
							name="secret"
							type="password"
							ref={secretField}
							required
							autoComplete="off"
							disabled={action.pending}
							aria-invalid={!!secretError}
							onChange={(e) => {
								reset();
								const v = e.target.value.trim();
								setPresent(!!v);
								change((n) => n + 1);
								setSecretError(
									v.length > 1024
										? "This is too long for a Microsoft secret. Copy only the Value."
										: v
											? secretProblem(v)
											: "",
								);
							}}
						/>
					</label>
					{secretError ? (
						<small role="alert" className={s.failure}>
							{secretError}
						</small>
					) : (
						<small>
							Copy the Value, not the Secret ID, from Certificates &amp; secrets. Pi never displays a saved
							secret.
						</small>
					)}
					{changed && (
						<label className={s.confirm}>
							<input type="checkbox" checked={confirmed} onChange={(e) => confirm(e.target.checked)} />
							Changing the application ID requires reconnecting every Microsoft mailbox. Use the new ID.
						</label>
					)}
					<p>
						Verify with a Microsoft account before saving. This checks the app ID, secret and redirect. It does
						not grant mailbox access. Keep this page open.
					</p>
					{valid ? (
						<SignInResume value="started-here">
							<SignInForm
								key={`${app}:${version}`}
								name="Microsoft"
								label="Verify and save with Microsoft"
								flow={flowOf(MicrosoftApp)}
								forThing={{
									thing,
									target: "registration",
									start: (_, ctx) => manage.startCheck({ id: app }, ctx),
								}}
								onDone={async (attempt) => {
									const field = secretField.current;
									if (!field?.value) return;
									const secret = new TextEncoder().encode(field.value.trim());
									field.value = "";
									setPresent(false);
									reset();
									try {
										const r = await action.run((ctx) => manage.setClient({ id: app, secret, attempt }, ctx));
										if (r.kind === "done") {
											setError(r.value.error);
											setSuccess(!r.value.error);
											if (!r.value.error) setId(app);
										}
									} finally {
										secret.fill(0);
									}
								}}
							/>
						</SignInResume>
					) : (
						<button type="button" disabled>
							{action.pending ? "Verifying application…" : "Verify and save with Microsoft"}
						</button>
					)}
					{(error || action.error) && (
						<div className={s.failure} role="alert">
							{error || action.error}
						</div>
					)}
					{success && <output>Verified by Microsoft. Saved in Pi Secrets. Open a Mailbox to sign in.</output>}
				</div>
			)}
		</section>
	);
}
