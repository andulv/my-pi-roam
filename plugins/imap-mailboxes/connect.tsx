import { PI_WORKSPACE, type ThingId } from "@earendil-works/pi-roam/v1";
import { flowOf } from "@earendil-works/pi-roam/v1/auth";
import { useAction, useLinks, useWorkspace } from "@earendil-works/pi-roam/v1/web";
import { SignInForm, SignInResume } from "@earendil-works/pi-roam/v1/web/auth";
import { useState } from "react";
import { type Folder, Mailbox, type Status } from "./contract.ts";
import { draftFolder } from "./draft-list.tsx";
import s from "./mail.module.css";
import { Callback } from "./registration.tsx";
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
			{!status.microsoft && (
				<p>
					Use the account that owns the mailbox, not necessarily the administrator who registered the app. Keep
					this page open until sign-in finishes.
				</p>
			)}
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
				Microsoft grants full IMAP access. Mail only downloads messages and flags unless an administrator enables
				organizing or draft sync. It never sends mail.
			</p>
			<details open={location.hostname === "127.0.0.1"}>
				<summary>Check the Web redirect URI</summary>
				<Callback />
				<small>
					The address must exactly match the Web redirect in Microsoft Entra. localhost and 127.0.0.1 are
					different.
				</small>
			</details>
			{status.phase && <small>Wait for the current sync to finish before saving account changes.</small>}
			{valid ? (
				<SignInResume value="started-here">
					<SignInForm
						key={JSON.stringify(fields)}
						name="Microsoft"
						methods={["oauth"]}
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
	status: Status;
	folders: Folder[] | undefined;
	onDone: () => void;
};
export function OrganizingSettings(props: SettingsProps) {
	if (!props.held.can.manage) return null;
	return (
		<>
			<OrganizingForm {...props} />
			{!props.status.gmail && <DraftSettings key={`sync-${props.status.draftFolder ?? ""}`} {...props} />}
			<AgentDraftSettings key={`agent-${!!props.status.agentDrafts}`} {...props} />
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
			<h2>Organizing</h2>
			<p>
				People and agents with Organize access, including anyone with Editor access or higher, can organize messages
				and folders. The reader marks messages read after three seconds in view. Folder moves, including deletions
				to Trash, rename folders directly on the server. Refresh syncs new folders and read flags.
			</p>
			<p>
				On label-based accounts, message moves happen directly on the server, even with manual refresh. Moving to
				Trash can affect every label. For other accounts, moving a message can mark the original for deletion before
				the new copy finishes uploading.
			</p>
			<fieldset className={s.accountFields} disabled={action.pending || !!status.phase}>
				<label className={s.confirm}>
					<input type="checkbox" checked={enabled} disabled={pending} onChange={(e) => enable(e.target.checked)} />
					Enable organizing
				</label>
				{pending && <small>Sync pending changes before disabling organizing.</small>}
				<label>
					Trash folder
					<select value={trashFolder} disabled={!enabled || !folders} onChange={(e) => setTrash(e.target.value)}>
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
				<button
					type="submit"
					className={s.primary}
					disabled={(pending && !enabled) || (enabled === status.organizing && trashFolder === status.trashFolder)}
				>
					Save organizing settings
				</button>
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
			<h2>Agent drafting</h2>
			<p>
				Agents with Editor or Admin access can create, read and edit shared drafts, including replies. They can’t
				see private local drafts unless a person shares them. Human Editors and Admins can edit drafts agents
				create.
				{!status.gmail && " With draft sync on, Pi uploads new and edited drafts at the next sync."} Pi never sends
				mail.
			</p>
			<fieldset className={s.accountFields} disabled={action.pending || !!status.phase}>
				<label className={s.confirm}>
					<input type="checkbox" checked={enabled} onChange={(e) => enable(e.target.checked)} />
					Enable agent drafting
				</label>
				<button type="submit" className={s.primary} disabled={enabled === !!status.agentDrafts}>
					Save agent drafting settings
				</button>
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
			<h2>Draft sync</h2>
			<p>
				Pi saves drafts locally. With draft sync on, Pi uploads new and edited drafts to IMAP at the next regular
				sync or manual refresh. Existing local drafts stay private until edited. People and agents with Read access
				can read synced drafts.
			</p>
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
				<label>
					Drafts folder
					<select value={folder} disabled={!enabled || !folders?.length} onChange={(e) => select(e.target.value)}>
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
				<button type="submit" className={s.primary} disabled={!canSave}>
					Save draft sync settings
				</button>
			</fieldset>
			{(error || action.error) && (
				<div className={s.failure} role="alert">
					{error || action.error}
				</div>
			)}
		</form>
	);
}
