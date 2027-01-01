import { PI_WORKSPACE, type ThingId } from "@earendil-works/pi-roam/v1";
import { flowOf } from "@earendil-works/pi-roam/v1/auth";
import { type Action, ChevronRightIcon, useAction, useLinks, useWorkspace } from "@earendil-works/pi-roam/v1/web";
import { SignInForm, SignInResume } from "@earendil-works/pi-roam/v1/web/auth";
import { type ReactNode, useState } from "react";
import { type Folder, Mailbox, type Status } from "./contract.ts";
import { draftFolder } from "./draft-list.tsx";
import s from "./mail.module.css";
import { Callback } from "./registration.tsx";
import { providerFiles, smtpHosts } from "./sending.ts";
import type { Held } from "./web.tsx";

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

function MicrosoftSignIn({
	held,
	thing,
	action,
	fields: { user, email, minutes },
	smtp,
	label,
	finish,
}: {
	held: Held;
	thing: ThingId;
	action: Action;
	fields: Pick<Status, "user" | "email" | "minutes">;
	smtp: boolean;
	label: string;
	finish: (error: string) => void;
}) {
	const manage = held.can.manage!;
	return (
		<SignInResume value="started-here">
			<SignInForm
				key={JSON.stringify([user, email, minutes, smtp])}
				name="Microsoft"
				methods={["oauth"]}
				label={label}
				flow={flowOf(Mailbox)}
				forThing={{
					thing,
					target: smtp ? "microsoft-smtp" : "microsoft",
					start: (method, ctx) => manage.startSignIn({ user, email, minutes, method, ...(smtp && { smtp }) }, ctx),
				}}
				onDone={async (attempt) => {
					const r = await action.run((ctx) => manage.finishSignIn({ attempt }, ctx));
					if (r.kind === "done") finish(r.value.error);
				}}
			/>
		</SignInResume>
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
	const signInValid = /^[^\s@"\\]+@[^\s@"\\]+$/.test(user.trim());
	const displayValid = !email.trim() || /^[^\s@]+@[^\s@]+$/.test(email.trim());
	const valid =
		signInValid && displayValid && !!interval && Number.isInteger(minutes) && minutes >= 0 && minutes <= 1440;
	if (!manage) return null;
	if (!status.clientReady) return <OpenRegistration app={status.app} />;
	const fields = { user: user.trim(), email: email.trim(), minutes };
	const finish = (message: string) => {
		setError(message);
		if (!message) onDone();
	};
	return (
		<>
			{!status.microsoft && <p>Sign in with the account that owns this mailbox.</p>}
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
					onChange={(e) => {
						setUser(e.target.value);
						setError("");
					}}
				/>
			</label>
			<label>
				Display address (optional)
				<input
					type="email"
					value={email}
					maxLength={320}
					placeholder="If different from your sign-in address"
					onChange={(e) => {
						setEmail(e.target.value);
						setError("");
					}}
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
					onChange={(e) => {
						changeInterval(e.target.value);
						setError("");
					}}
				/>
			</label>
			{status.microsoft && (fields.email !== (status.email ?? "") || minutes !== status.minutes) && (
				<button
					className={s.primary}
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
			{!status.microsoft && (
				<details open={location.hostname === "127.0.0.1"}>
					<summary>Web redirect URI</summary>
					<Callback />
					<small>
						The address must exactly match the Web redirect in Microsoft Entra. localhost and 127.0.0.1 are
						different.
					</small>
				</details>
			)}
			{status.phase && <small>Wait for the current sync to finish before saving account changes.</small>}
			{valid ? (
				<MicrosoftSignIn
					{...{ held, thing, action, fields, finish }}
					smtp={!!status.sending}
					label={status.microsoft ? "Reconnect with Microsoft" : "Sign in with Microsoft"}
				/>
			) : (
				<small>
					{!user.trim()
						? "Enter your Microsoft sign-in address to continue."
						: !signInValid
							? "Check the Microsoft sign-in address."
							: !displayValid
								? "Correct the display address or leave it blank."
								: "Enter a whole number from 0 to 1440 minutes."}
				</small>
			)}
			{action.pending && <small>Saving the mailbox and preparing to sync…</small>}
			{(error || action.error) && (
				<div className={s.failure} role="alert">
					{error || action.error}
				</div>
			)}
		</>
	);
}

type SettingsProps = {
	held: Held;
	thing: ThingId;
	status: Status;
	folders: Folder[] | undefined;
	onDone: () => void;
};

function Setting({ title, value, children }: { title: string; value: string; children: ReactNode }) {
	return (
		<details className={s.setting}>
			<summary>
				<span>{title}</span>
				<small title={value}>{value}</small>
				<ChevronRightIcon size={16} />
			</summary>
			<div className={s.fields}>{children}</div>
		</details>
	);
}

export function MailboxSettings({
	children,
	poll,
	...props
}: SettingsProps & { children: ReactNode; poll: () => Promise<void> }) {
	const { status } = props;
	if (!props.held.can.manage) return null;
	if (!status.host) return children;
	const provider = status.gmail ? "Gmail" : status.microsoft ? "Microsoft" : "IMAP";
	const interval = status.minutes ? `Every ${status.minutes} min` : "Manual";
	return (
		<>
			<div>
				<Setting title="Connection" value={`${provider} · ${interval}`}>
					{children}
				</Setting>
				{status.available && (
					<Setting title="Sending" value={status.sending ? "On" : "Off"}>
						<SendingSettings
							key={JSON.stringify([status.host, status.user, status.sending])}
							{...props}
							poll={poll}
						/>
					</Setting>
				)}
			</div>
			{status.available && (
				<>
					<h2>Mailbox</h2>
					<div>
						<Setting
							title="Organizing"
							value={
								!status.organizing ? "Off" : status.trashFolder ? `On · Trash: ${status.trashFolder}` : "On"
							}
						>
							<OrganizingForm key={JSON.stringify([status.organizing, status.trashFolder])} {...props} />
						</Setting>
						{!status.gmail && (
							<Setting title="Draft sync" value={status.draftFolder ? `On · ${status.draftFolder}` : "Off"}>
								<DraftSettings key={status.draftFolder ?? ""} {...props} />
							</Setting>
						)}
						<Setting title="Agent drafting" value={status.agentDrafts ? "On" : "Off"}>
							<AgentDraftSettings key={String(!!status.agentDrafts)} {...props} />
						</Setting>
					</div>
				</>
			)}
		</>
	);
}

function OrganizingForm({ held, status, folders, onDone }: SettingsProps) {
	const manage = held.can.manage!;
	const action = useAction(held);
	const [error, setError] = useState("");
	const [enabled, enable] = useState(status.organizing);
	const [trashFolder, setTrash] = useState(status.trashFolder);
	const pending = status.changes.length > 0;
	return (
		<form
			className={s.fields}
			onChange={() => setError("")}
			onSubmit={async (e) => {
				e.preventDefault();
				const r = await action.run((ctx) => manage.setOrganizing({ enabled, trashFolder }, ctx));
				if (r.kind === "done") {
					if (r.value.error) setError(r.value.error);
					else onDone();
				}
			}}
		>
			<small>
				People and agents with Organize access can move mail and folders. Messages are marked read after 3 seconds.
				{status.gmail && " Trash affects all Gmail labels."}
			</small>
			<fieldset className={s.accountFields} disabled={action.pending || !!status.phase}>
				<label className={s.confirm}>
					<input type="checkbox" checked={enabled} disabled={pending} onChange={(e) => enable(e.target.checked)} />
					Enable organizing
				</label>
				{pending && <small>Sync pending changes before disabling organizing.</small>}
				{enabled && (
					<label>
						Trash folder
						<select value={trashFolder} disabled={!folders} onChange={(e) => setTrash(e.target.value)}>
							<option value="">Not set</option>
							{trashFolder && !folders?.some(({ name }) => name === trashFolder) && (
								<option disabled value={trashFolder}>
									{trashFolder} (unavailable)
								</option>
							)}
							{folders?.map(({ name }) => (
								<option key={name} value={name}>
									{name}
								</option>
							))}
						</select>
					</label>
				)}
				{(enabled !== status.organizing || trashFolder !== status.trashFolder) && (
					<button
						type="submit"
						className={s.primary}
						disabled={pending && !enabled}
						aria-label="Save organizing settings"
					>
						Save
					</button>
				)}
			</fieldset>
			{(error || action.error) && (
				<div className={s.failure} role="alert">
					{error || action.error}
				</div>
			)}
		</form>
	);
}

function AgentDraftSettings({ held, status, onDone }: SettingsProps) {
	const action = useAction(held);
	const [error, setError] = useState("");
	const [enabled, enable] = useState(!!status.agentDrafts);
	return (
		<form
			className={s.fields}
			onChange={() => setError("")}
			onSubmit={async (e) => {
				e.preventDefault();
				const r = await action.run((ctx) => held.can.manage!.setAgentDrafts({ enabled }, ctx));
				if (r.kind === "done") {
					if (r.value.error) setError(r.value.error);
					else onDone();
				}
			}}
		>
			<small>Agents with Editor or Admin access can create and edit shared drafts, but can’t send mail.</small>
			<fieldset className={s.accountFields} disabled={action.pending || !!status.phase}>
				<label className={s.confirm}>
					<input type="checkbox" checked={enabled} onChange={(e) => enable(e.target.checked)} />
					Enable agent drafting
				</label>
				{enabled !== !!status.agentDrafts && (
					<button type="submit" className={s.primary} aria-label="Save agent drafting settings">
						Save
					</button>
				)}
			</fieldset>
			{(error || action.error) && (
				<div className={s.failure} role="alert">
					{error || action.error}
				</div>
			)}
		</form>
	);
}

function DraftSettings({ held, status, folders, onDone }: SettingsProps) {
	const action = useAction(held);
	const [error, setError] = useState("");
	const current = status.draftFolder ?? "";
	const [enabled, enable] = useState(!!current);
	const [folder, select] = useState(current);
	const available = folders?.some(({ name }) => name === folder);
	const destination = enabled ? folder : "";
	const canSave = destination !== current && (!enabled || available);
	return (
		<form
			className={s.fields}
			onChange={() => setError("")}
			onSubmit={async (e) => {
				e.preventDefault();
				if (!canSave) return;
				const r = await action.run((ctx) => held.can.manage!.setDrafts({ draftFolder: destination }, ctx));
				if (r.kind === "done") {
					if (r.value.error) setError(r.value.error);
					else onDone();
				}
			}}
		>
			<small>New and edited drafts upload on refresh. Anyone with Read access can see synced drafts.</small>
			<fieldset className={s.accountFields} disabled={action.pending || !!status.phase}>
				<label className={s.confirm}>
					<input
						type="checkbox"
						checked={enabled}
						disabled={!enabled && !folders?.length}
						onChange={(e) => {
							enable(e.target.checked);
							if (e.target.checked && !folder && folders) select(draftFolder(folders) ?? "");
						}}
					/>
					Enable draft sync
				</label>
				{enabled && (
					<label>
						Drafts folder
						<select value={folder} disabled={!folders?.length} onChange={(e) => select(e.target.value)}>
							<option disabled value="">
								Choose a folder
							</option>
							{folder && !available && (
								<option disabled value={folder}>
									{folder} (unavailable)
								</option>
							)}
							{folders?.map(({ name }) => (
								<option key={name} value={name}>
									{name}
								</option>
							))}
						</select>
					</label>
				)}
				{(enabled !== !!current || destination !== current) && (
					<button type="submit" className={s.primary} disabled={!canSave} aria-label="Save draft sync settings">
						Save
					</button>
				)}
			</fieldset>
			{(error || action.error) && (
				<div className={s.failure} role="alert">
					{error || action.error}
				</div>
			)}
		</form>
	);
}

function SendingSettings({
	held,
	thing,
	status,
	folders,
	onDone,
	poll,
}: SettingsProps & { poll: () => Promise<void> }) {
	const manage = held.can.manage!;
	const action = useAction(held);
	const [error, setError] = useState("");
	const [tested, setTested] = useState(false);
	const saved = status.sending;
	const hosts = smtpHosts(status);
	const ports = status.microsoft ? [587] : [587, 465];
	const needsConsent = status.microsoft && !status.smtpConsent;
	const [enabled, enable] = useState(!!saved);
	const [host, setHost] = useState(saved?.host ?? hosts[0]);
	const [port, setPort] = useState(saved?.port ?? 587);
	const [provider, setProvider] = useState(saved ? !saved.sentFolder : providerFiles(status));
	const [chosen, select] = useState(saved?.sentFolder);
	const folder =
		chosen ?? (hosts[0] === "smtp.domeneshop.no" && folders?.some((f) => f.name === "Sent") ? "Sent" : "");
	const available = folders?.some(({ name }) => name === folder);
	const sentFolder = provider ? "" : folder;
	const sending = { host, port, sentFolder };
	const canTest = enabled && !needsConsent && hosts.includes(host) && ports.includes(port);
	const changed = !saved || saved.host !== host || saved.port !== port || saved.sentFolder !== sentFolder;
	const canSave = enabled ? canTest && (provider || available) && changed : !!saved;
	const reset = () => {
		setTested(false);
		setError("");
	};
	const finish = (message: string) => {
		setError(message);
		if (!message) onDone();
	};
	return (
		<section className={s.fields}>
			<small>Only people with Send access can send from this account.</small>
			<fieldset className={s.accountFields} disabled={action.pending || !!status.phase} onChange={reset}>
				{needsConsent &&
					(status.clientReady ? (
						<MicrosoftSignIn
							{...{ held, thing, action }}
							finish={(message) => {
								setError(message);
								if (!message) void poll();
							}}
							fields={status}
							smtp
							label="Authorize sending with Microsoft"
						/>
					) : (
						<small>Configure Microsoft Mail sign-in first.</small>
					))}
				{(!needsConsent || enabled) && (
					<label className={s.confirm}>
						<input type="checkbox" checked={enabled} onChange={(e) => enable(e.target.checked)} />
						Enable sending
					</label>
				)}
				{enabled && (
					<>
						<label>
							SMTP server
							<select value={host} disabled={hosts.length === 1} onChange={(e) => setHost(e.target.value)}>
								{hosts.map((name) => (
									<option key={name}>{name}</option>
								))}
							</select>
						</label>
						<label>
							SMTP port
							<select value={port} disabled={status.microsoft} onChange={(e) => setPort(Number(e.target.value))}>
								<option value={587}>587 · STARTTLS required</option>
								{!status.microsoft && <option value={465}>465 · Implicit TLS</option>}
							</select>
						</label>
						<button
							type="button"
							disabled={!canTest}
							onClick={async () => {
								reset();
								const r = await action.run((ctx) => manage.testSending({ sending }, ctx));
								if (r.kind === "done") {
									setError(r.value.error);
									setTested(!r.value.error);
								}
							}}
						>
							Test connection
						</button>
						{tested && <output>Connection successful. No email was sent.</output>}
						<label>
							Sent copy
							<select
								value={provider ? "provider" : "pi"}
								onChange={(e) => setProvider(e.target.value === "provider")}
							>
								<option value="provider">Provider saves a copy</option>
								<option value="pi">Pi saves a copy</option>
							</select>
						</label>
						{!provider && providerFiles(status) && (
							<small>If your provider already saves a copy, Pi will create a duplicate.</small>
						)}
						{!provider && (
							<label>
								Sent folder
								<select value={folder} disabled={!folders?.length} onChange={(e) => select(e.target.value)}>
									<option disabled value="">
										Choose a folder
									</option>
									{folder && !available && (
										<option disabled value={folder}>
											{folder} (unavailable)
										</option>
									)}
									{folders?.map(({ name }) => (
										<option key={name} value={name}>
											{name}
										</option>
									))}
								</select>
							</label>
						)}
					</>
				)}
				{(enabled ? changed : !!saved) && (
					<button
						aria-label="Save sending settings"
						type="button"
						className={s.primary}
						disabled={!canSave}
						onClick={async () => {
							reset();
							const r = await action.run((ctx) => manage.setSending(enabled ? { sending } : {}, ctx));
							if (r.kind === "done") finish(r.value.error);
						}}
					>
						Save
					</button>
				)}
			</fieldset>
			{action.pending && <output>Checking sending settings…</output>}
			{(error || action.error) && (
				<div className={s.failure} role="alert">
					{error || action.error}
				</div>
			)}
		</section>
	);
}
