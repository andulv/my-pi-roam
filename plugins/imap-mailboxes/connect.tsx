import { type Context, PI_WORKSPACE, type ThingId } from "@earendil-works/pi-roam/v1";
import { flowOf } from "@earendil-works/pi-roam/v1/auth";
import { ChevronRightIcon, useAction, useLinks, useWorkspace } from "@earendil-works/pi-roam/v1/web";
import { SignInForm, SignInResume } from "@earendil-works/pi-roam/v1/web/auth";
import { type ReactNode, useEffect, useState } from "react";
import { type Folder, Mailbox, type Status } from "./contract.ts";
import s from "./mail.module.css";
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

type Props = {
	held: Held;
	thing: ThingId;
	status: Status;
	folders: Folder[] | undefined;
	onDone: () => void;
	poll: () => Promise<void>;
};
type Manage = NonNullable<Held["can"]["manage"]>;
type Save = (call: (ctx: Context) => Promise<{ error: string }>, success?: () => void) => Promise<void>;
type Settings = Pick<Props, "thing" | "status" | "folders" | "poll"> & { manage: Manage; save: Save };

function Setting({ title, value, children }: { title: string; value: string; children: ReactNode }) {
	const [open, setOpen] = useState(false);
	return (
		<details className={s.setting} onToggle={(e) => setOpen(e.currentTarget.open)}>
			<summary>
				<span>{title}</span>
				<small title={value}>{value}</small>
				<ChevronRightIcon size={16} />
			</summary>
			{open && <div className={s.fields}>{children}</div>}
		</details>
	);
}

export function MailboxSettings({ held, thing, status, folders, onDone, poll }: Props) {
	const manage = held.can.manage!;
	const action = useAction(held);
	const [error, fail] = useState("");
	const [provider, choose] = useState("imap");
	const save: Save = async (call, success = onDone) => {
		fail("");
		const result = await action.run(call);
		if (result.kind !== "done") return;
		if (result.value.error) fail(result.value.error);
		else success();
	};
	const props = { manage, thing, status, folders, save, poll };
	const method = !status.host ? provider : (status.gmail ?? (status.microsoft ? "microsoft" : "imap"));
	const connection = <Connection key={method} {...props} method={method} held={held} />;
	const name = status.gmail ? "Gmail" : status.microsoft ? "Microsoft" : "IMAP";
	const interval = status.minutes ? `Every ${status.minutes} min` : "Manual";
	return (
		<>
			<fieldset className={s.accountFields} disabled={action.pending} onChange={() => fail("")}>
				{!status.host ? (
					<>
						<label>
							Account type
							<select value={provider} onChange={(e) => choose(e.target.value)}>
								<option value="imap">IMAP · Password or app password</option>
								<option value="microsoft">Microsoft 365 / Outlook.com</option>
								<option value="oauth">Gmail · Sign in with Google</option>
								<option value="password">Gmail · Google app password</option>
							</select>
						</label>
						{connection}
					</>
				) : (
					<>
						<div>
							<Setting title="Connection" value={`${name} · ${interval}`}>
								{connection}
							</Setting>
							{status.available && (
								<Setting title="Sending" value={status.sending ? "On" : "Off"}>
									<SendingSettings {...props} />
								</Setting>
							)}
						</div>
						{status.available && (
							<>
								<h2>Mailbox</h2>
								<MailboxOptions {...props} />
							</>
						)}
					</>
				)}
			</fieldset>
			{action.pending && <output>Checking settings…</output>}
			{(error || action.error) && (
				<div role="alert" className={s.failure}>
					{error || action.error}
				</div>
			)}
		</>
	);
}

function SignIn({
	manage,
	thing,
	save,
	label,
	user,
	minutes,
	email,
	registration,
	smtp,
	success,
}: Pick<Settings, "manage" | "thing" | "save"> &
	Pick<Status, "user" | "minutes" | "email" | "registration"> & {
		label: string;
		smtp?: boolean;
		success?: () => void;
	}) {
	const target = registration ? "google" : smtp ? "microsoft-smtp" : "microsoft";
	return (
		<SignInResume value="started-here">
			<SignInForm
				key={JSON.stringify([user, email, minutes, registration, smtp])}
				name={registration ? "Google" : "Microsoft"}
				methods={[registration ? "google" : "oauth"]}
				label={label}
				flow={flowOf(Mailbox)}
				forThing={{
					thing,
					target,
					start: (method, ctx) => manage.startSignIn({ method, user, email, minutes, registration, smtp }, ctx),
				}}
				onDone={(attempt) => save((ctx) => manage.finishSignIn({ attempt }, ctx), success)}
			/>
		</SignInResume>
	);
}

function GoogleSignIn({
	held,
	manage,
	thing,
	status,
	save,
	minutes,
}: Settings & { held: Held; minutes: number | undefined }) {
	const { overlap } = useAction(held);
	const [list, setList] = useState<Awaited<ReturnType<Manage["googleRegistrations"]>>>();
	const [selected, select] = useState<string>();
	useEffect(() => {
		void overlap((ctx) => manage.googleRegistrations({}, ctx)).then((r) =>
			setList(r.kind === "done" ? r.value : { available: false, choices: [], error: r.error }),
		);
	}, [manage, overlap]);
	if (!list) return <small>Loading Google applications…</small>;
	const local =
		location.protocol === "http:" && location.port && ["localhost", "127.0.0.1"].includes(location.hostname);
	const choices = list.choices.filter((c) => c.web || local);
	if (!choices.length)
		return (
			<output>
				{list.error ||
					(list.choices.length
						? "Desktop clients require local HTTP. Choose a Web client for this address."
						: "Ask an administrator to set up a Google app registration in Settings.")}
			</output>
		);
	// Never substitute another registration on reconnect.
	const id = selected ?? status.registration ?? (choices.length === 1 ? choices[0].id : "");
	const current = choices.find((c) => c.id === id);
	return (
		<>
			<label>
				Google application
				<select value={current?.id ?? ""} onChange={(e) => select(e.target.value)}>
					{!current && (
						<option disabled value="">
							{status.registration
								? "Previous application unavailable. Choose another."
								: "Choose an application"}
						</option>
					)}
					{choices.map((c) => (
						<option key={c.id} value={c.id}>
							{c.name || c.clientId}
							{c.name && choices.some((o) => o.id !== c.id && o.name === c.name) && ` · ${c.clientId}`}
						</option>
					))}
				</select>
			</label>
			{!status.host && <small>Google grants full mail access, including deletion. Pi starts read-only.</small>}
			{current && minutes !== undefined && (
				<SignIn
					{...{ manage, thing, save, minutes }}
					registration={current.id}
					user=""
					label={status.host ? "Reconnect with Google" : "Sign in with Google"}
				/>
			)}
		</>
	);
}

function Connection({ method, ...props }: Settings & { held: Held; method: string }) {
	const { status, manage, thing, save } = props;
	const configured = !!status.host;
	const microsoft = method === "microsoft",
		google = method === "oauth",
		app = method === "password";
	const password = app || method === "imap";
	const [user, setUser] = useState(status.user),
		[email, setEmail] = useState(status.email ?? "");
	const [interval, changeInterval] = useState(String(status.minutes));
	const minutes = Number(interval);
	const valid = !!interval && Number.isInteger(minutes) && minutes >= 0 && minutes <= 1440;
	const changed = minutes !== status.minutes || email !== (status.email ?? "");
	const address = /^[^\s@"\\]+@[^\s@"\\]+$/;
	const canSignIn = address.test(user.trim()) && (!email.trim() || address.test(email.trim()));
	if (microsoft && !status.clientReady) return <OpenRegistration app={status.app} />;
	return (
		<>
			<form
				className={s.fields}
				onSubmit={(e) => {
					e.preventDefault();
					if (status.phase || (!password && (!configured || !changed))) return;
					const form = e.currentTarget;
					const data = new FormData(form);
					const field = form.elements.namedItem("password") as HTMLInputElement | null;
					if (field) field.value = "";
					const host = app ? "imap.gmail.com" : String(data.get("host") ?? status.host).trim();
					const port = app ? 993 : Number(data.get("port") ?? status.port);
					void save((ctx) =>
						manage.configure(
							{
								host,
								port,
								user: user.trim(),
								email: email.trim(),
								minutes,
								password: String(data.get("password") ?? ""),
							},
							ctx,
						),
					);
				}}
			>
				{method === "imap" && (
					<div className={s.inline}>
						<label>
							IMAP server
							<input
								required
								readOnly={configured}
								maxLength={253}
								name="host"
								defaultValue={status.host}
								placeholder="imap.example.com"
							/>
						</label>
						<label>
							TLS port
							<input
								required
								readOnly={configured}
								type="number"
								min={1}
								max={65535}
								name="port"
								defaultValue={status.port}
							/>
						</label>
					</div>
				)}
				{!google && (
					<label>
						{microsoft ? "Microsoft sign-in address" : app ? "Gmail address" : "Username"}
						<input
							name="user"
							type={method === "imap" ? "text" : "email"}
							autoComplete="username"
							required
							readOnly={configured}
							maxLength={320}
							value={user}
							onChange={(e) => setUser(e.target.value)}
							placeholder="you@example.com"
						/>
					</label>
				)}
				{(microsoft || method === "imap") && (
					<label>
						Email address (if different)
						<input type="email" maxLength={320} value={email} onChange={(e) => setEmail(e.target.value)} />
					</label>
				)}
				{password && (
					<label>
						{app ? "Google app password" : "Password or app password"}
						<input
							type="password"
							name="password"
							maxLength={1024}
							autoComplete={app ? "off" : "current-password"}
							required={!configured}
							placeholder={configured ? "Leave blank to keep current password" : ""}
						/>
					</label>
				)}
				{app && (
					<small>
						Use the 16 letters from{" "}
						<a href="https://myaccount.google.com/apppasswords" target="_blank" rel="noopener noreferrer">
							Google app passwords
						</a>
						, not your Google password.
					</small>
				)}
				<label>
					Refresh interval in minutes (0 for manual)
					<input
						required
						type="number"
						min={0}
						max={1440}
						value={interval}
						onChange={(e) => changeInterval(e.target.value)}
					/>
				</label>
				{(password || (configured && changed)) && (
					<button type="submit" disabled={!!status.phase || !valid} className={s.primary}>
						{configured ? "Save changes" : "Connect and sync"}
					</button>
				)}
			</form>
			{!valid && <small>Enter a whole number from 0 to 1440.</small>}
			{google && <GoogleSignIn {...props} minutes={valid ? minutes : undefined} />}
			{microsoft && valid && !canSignIn && <small>Enter a valid Microsoft address to continue.</small>}
			{microsoft && valid && canSignIn && (
				<SignIn
					{...{ manage, thing, save, minutes }}
					user={user.trim()}
					email={email.trim()}
					smtp={!!status.sending}
					label={configured ? "Reconnect with Microsoft" : "Sign in with Microsoft"}
				/>
			)}
		</>
	);
}
function FolderPicker({
	folders,
	label,
	value,
	select,
	empty,
}: {
	folders: Folder[] | undefined;
	label: string;
	value: string;
	select: (name: string) => void;
	empty?: string;
}) {
	return (
		<label>
			{label}
			<select value={value} onChange={(e) => select(e.target.value)}>
				<option value="" disabled={!empty}>
					{empty ?? "Choose a folder"}
				</option>
				{value && !folders?.some((f) => f.name === value) && (
					<option disabled value={value}>
						{value} (unavailable)
					</option>
				)}
				{folders?.map(({ name }) => (
					<option key={name}>{name}</option>
				))}
			</select>
		</label>
	);
}

function MailboxOptions({ status, manage, folders, save }: Settings) {
	const [organize, setOrganize] = useState(status.organizing);
	const [trash, setTrash] = useState(status.trashFolder);
	const [drafts, setDrafts] = useState(status.draftFolder ?? "");
	const [agents, setAgents] = useState(!!status.agentDrafts);
	const pending = status.changes.length > 0;
	return (
		<div>
			<Setting
				title="Organizing"
				value={!status.organizing ? "Off" : status.trashFolder ? `On · Trash: ${status.trashFolder}` : "On"}
			>
				<label className={s.confirm}>
					<input
						type="checkbox"
						checked={organize}
						disabled={pending}
						onChange={(e) => setOrganize(e.target.checked)}
					/>
					Enable organizing
				</label>
				<small>
					Editors, including agents, can move mail. Messages in view for three seconds are marked read.
					{status.gmail && " Trash affects all Gmail labels."}
				</small>
				{pending && <small>Sync pending changes before disabling organizing.</small>}
				{organize && (
					<FolderPicker folders={folders} label="Trash folder" value={trash} select={setTrash} empty="Not set" />
				)}
				{(organize !== status.organizing || trash !== status.trashFolder) && (
					<button
						type="button"
						className={s.primary}
						disabled={!!status.phase || (pending && !organize)}
						onClick={() => save((ctx) => manage.setOrganizing({ enabled: organize, trashFolder: trash }, ctx))}
					>
						Save
					</button>
				)}
			</Setting>
			{!status.gmail && (
				<Setting title="Draft sync" value={status.draftFolder ?? "Off"}>
					<FolderPicker
						folders={folders}
						label="Publish drafts on refresh"
						value={drafts}
						select={setDrafts}
						empty="Off"
					/>
					<small>Everyone with Read access can see published drafts, including Bcc.</small>
					{drafts !== (status.draftFolder ?? "") && (
						<button
							type="button"
							className={s.primary}
							disabled={!!status.phase}
							onClick={() => save((ctx) => manage.setDrafts({ draftFolder: drafts }, ctx))}
						>
							Save
						</button>
					)}
				</Setting>
			)}
			<Setting title="Agent drafting" value={status.agentDrafts ? "On" : "Off"}>
				<label className={s.confirm}>
					<input type="checkbox" checked={agents} onChange={(e) => setAgents(e.target.checked)} />
					Enable agent drafting
				</label>
				<small>Editor and Admin agents can create and edit shared drafts, not send them.</small>
				{agents !== !!status.agentDrafts && (
					<button
						type="button"
						className={s.primary}
						disabled={!!status.phase}
						onClick={() => save((ctx) => manage.setAgentDrafts({ enabled: agents }, ctx))}
					>
						Save
					</button>
				)}
			</Setting>
		</div>
	);
}

function SendingSettings({ manage, thing, status, folders, poll, save }: Settings) {
	const saved = status.sending;
	const hosts = smtpHosts(status);
	const [enabled, enable] = useState(!!saved);
	const [host, setHost] = useState(saved?.host ?? hosts[0]);
	const [port, setPort] = useState(saved?.port ?? 587);
	const [provider, setProvider] = useState(saved ? !saved.sentFolder : providerFiles(status));
	const [chosen, select] = useState(saved?.sentFolder);
	const [tested, setTested] = useState(false);
	const folder =
		chosen ?? (hosts[0] === "smtp.domeneshop.no" && folders?.some((f) => f.name === "Sent") ? "Sent" : "");
	const sending = { host, port, sentFolder: provider ? "" : folder };
	const changed = !saved || saved.host !== host || saved.port !== port || saved.sentFolder !== sending.sentFolder;
	if (status.microsoft && !status.smtpConsent)
		return status.clientReady ? (
			<SignIn
				{...{ manage, thing, save }}
				user={status.user}
				email={status.email}
				minutes={status.minutes}
				smtp
				label="Authorize sending with Microsoft"
				success={poll}
			/>
		) : (
			<OpenRegistration app={status.app} />
		);
	return (
		<fieldset className={s.accountFields} disabled={!!status.phase} onChange={() => setTested(false)}>
			<label className={s.confirm}>
				<input type="checkbox" checked={enabled} onChange={(e) => enable(e.target.checked)} />
				Enable sending
			</label>
			<small>Only people with Send access can send mail.</small>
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
						onClick={() => {
							setTested(false);
							void save(
								(ctx) => manage.testSending({ sending }, ctx),
								() => setTested(true),
							);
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
					{!provider && <FolderPicker folders={folders} label="Sent folder" value={folder} select={select} />}
					{!provider && providerFiles(status) && (
						<small>If your provider saves a copy, Pi will create a duplicate.</small>
					)}
				</>
			)}
			{(enabled ? changed : !!saved) && (
				<button
					type="button"
					className={s.primary}
					disabled={enabled && !provider && !folders?.some((f) => f.name === folder)}
					onClick={() => save((ctx) => manage.setSending(enabled ? { sending } : {}, ctx))}
				>
					Save
				</button>
			)}
		</fieldset>
	);
}
