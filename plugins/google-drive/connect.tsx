// Choosing registrations and signing in for one Google account, and answering Google's questions.
import { Button } from "@earendil-works/elanor-react";
import { mayMake, type ThingId } from "@earendil-works/pi-roam/v1";
import { flowOf } from "@earendil-works/pi-roam/v1/auth";
import {
	AddThing,
	CheckIcon,
	ErrorLine,
	ThingPart,
	type ThingSettingsProps,
	useAction,
	useMessages,
	useWorkspace,
} from "@earendil-works/pi-roam/v1/web";
import { SignInForm, SignInResume } from "@earendil-works/pi-roam/v1/web/auth";
import { Registration } from "catherder-google-auth/contract";
import { Fragment, useCallback, useEffect, useRef, useState } from "react";
import { AccountKind, type Info, type Registrations } from "./contract.ts";
import css from "./google.module.css";
import type { Question } from "./mcp.ts";
import { messages } from "./messages.ts";
import { ACCESS_NAMES, type Access } from "./services.ts";

type Account = ThingSettingsProps<typeof AccountKind, readonly ["info"]>;
type Manage = NonNullable<Account["held"]["can"]["manage"]>;
type Choices = Registrations["choices"];

const ACCESS_TEXT = {
	drive: "accessDrive",
	docs: "accessDocs",
	sheets: "accessSheets",
	slides: "accessSlides",
	organize: "accessOrganize",
} as const satisfies Record<Access, string>;

/** An explicit Skip wins over the default. Never substitute another registration for a pick that disappeared. */
function selection(choices: Choices, saved: string, picked: string | undefined): string {
	if (picked !== undefined) return choices.some(({ id }) => id === picked) ? picked : "";
	if (choices.some(({ id }) => id === saved)) return saved;
	return choices.length === 1 ? (choices[0]?.id ?? "") : "";
}

function Picker({
	choices,
	label,
	onChange,
	saved,
	value,
}: {
	readonly choices: Choices;
	readonly label: string;
	readonly onChange: (value: string) => void;
	readonly saved: boolean;
	readonly value: string;
}) {
	const { t } = useMessages(messages);
	return (
		<label className={css.registration}>
			{label}
			<select
				aria-label={label}
				value={value}
				disabled={!choices.length}
				onChange={({ target }) => onChange(target.value)}
			>
				<option value="">{t(saved ? "keepGrant" : choices.length ? "skip" : "noRegistration")}</option>
				{choices.map(({ id, name, clientId }) => (
					<option key={id} value={id} title={clientId}>
						{choices.some((other) => other.id !== id && other.name === name) ? `${name} · ${clientId}` : name}
					</option>
				))}
			</select>
		</label>
	);
}

/** Load on opening the account, and again on request or when a registration or grant was saved. */
function useRegistrations(manage: Manage) {
	const { overlap, error } = useAction(manage);
	const [registrations, setRegistrations] = useState<Registrations>();
	const latest = useRef(0);
	const refresh = useCallback(() => {
		const turn = ++latest.current;
		setRegistrations(undefined);
		void overlap((ctx) => manage.registrations({}, ctx)).then((answer) => {
			if (turn === latest.current && answer.kind === "done") setRegistrations(answer.value);
		});
	}, [manage, overlap]);
	useEffect(() => refresh(), [refresh]);
	return { error, refresh, registrations };
}

/** The server lists registrations this manager may use, and checks the chosen ones again at sign-in. */
function Connect({
	info,
	manage,
	thing,
	wanted,
	workspace,
}: Pick<Account, "thing" | "workspace"> & {
	readonly info: Info;
	readonly manage: Manage;
	readonly wanted: Access | undefined;
}) {
	const { access, status, view } = info;
	const fresh = status === "new" && view === "off";
	const ended = status === "expired" || view === "expired";
	const { t } = useMessages(messages);
	const place = useWorkspace(workspace, ["makes"]);
	const [making, make] = useState(false);
	const [made, setMade] = useState<ThingId>();
	const [adding, add] = useState(wanted !== undefined && !access.includes(wanted));
	const [pickedAgents, pickAgents] = useState<string>();
	const [pickedView, pickView] = useState<string>();
	// Do not expand an existing grant just because a view registration became available.
	const [picked, pick] = useState<readonly Access[]>(() =>
		ACCESS_NAMES.filter((one) => one === wanted || (status === "new" && one !== "organize") || access.includes(one)),
	);
	const action = useAction(manage);
	const { error, refresh, registrations } = useRegistrations(manage);

	if (!registrations && !error) return <p className={css.note}>{t("loading")}</p>;
	if (!registrations?.available)
		return (
			<>
				{error ? <ErrorLine text={error} /> : <p role="alert">{t("providerMissing")}</p>}
				<Button hierarchy="secondary" onClick={refresh}>
					{t("retry")}
				</Button>
			</>
		);
	const { choices, problem } = registrations;
	if (!fresh && !adding && !ended && !problem) {
		const agents = choices.find(({ id }) => id === registrations.agents);
		const view = choices.find(({ id }) => id === registrations.view);
		return (
			<>
				{view && <p className={css.note}>{t("viewUsing", view.name)}</p>}
				{agents && <p className={css.note}>{t("agentsUsing", agents.name)}</p>}
				<Button
					hierarchy="secondary"
					onClick={() => {
						add(true);
						refresh();
					}}
				>
					{t("addAccess")}
				</Button>
			</>
		);
	}
	// Make in this place, then show the registration plugin's own Settings here. Drive never handles the JSON.
	if (made)
		return (
			<>
				<div className={css.registrationSettings}>
					<ThingPart workspace={workspace} thing={made} part="Settings" />
				</div>
				<Button
					hierarchy="secondary"
					onClick={() => {
						setMade(undefined);
						refresh();
					}}
				>
					{t("done")}
				</Button>
			</>
		);

	const canMake = place.kind === "ready" && mayMake(place.held.data.makes, Registration);
	const local =
		location.protocol === "http:" && !!location.port && ["localhost", "127.0.0.1"].includes(location.hostname);
	const suitable = choices.filter(({ web }) => local || web);
	const views = suitable.filter(({ agentMarked }) => !agentMarked);
	const agents = suitable.filter(({ agentMarked }) => agentMarked);
	const viewId = selection(views, registrations.view, pickedView);
	const agentId = selection(agents, registrations.agents, pickedAgents);
	// An empty id leaves the corresponding grant alone, including when only its counterpart needs a round.
	const forView = view !== "connected" || problem || viewId !== registrations.view ? viewId : "";
	const more = picked.some((one) => !access.includes(one));
	const forAgents =
		picked.length && (status !== "connected" || problem || agentId !== registrations.agents || more) ? agentId : "";
	return (
		<>
			<h2>{t(fresh || ended ? "connectTitle" : "addTitle")}</h2>
			{problem && (
				<p role="alert">
					{problem} {t("fixRegistration")}
				</p>
			)}
			<p>{t("connectAsk")}</p>
			<Picker
				choices={views}
				label={t("viewRegistration")}
				onChange={pickView}
				saved={view !== "off"}
				value={viewId}
			/>
			{viewId ? <p>{t("viewAccess")}</p> : <p className={css.note}>{t("needView")}</p>}
			<Picker
				choices={agents}
				label={t("agentRegistration")}
				onChange={pickAgents}
				saved={status !== "new"}
				value={agentId}
			/>
			{agentId ? (
				ACCESS_NAMES.map((one) => {
					const granted = access.includes(one);
					return (
						<label key={one} className={css.check}>
							<input
								type="checkbox"
								checked={picked.includes(one)}
								disabled={granted}
								onChange={({ target }) =>
									pick(target.checked ? [...picked, one] : picked.filter((other) => other !== one))
								}
							/>
							{granted ? t("granted", t(ACCESS_TEXT[one])) : t(ACCESS_TEXT[one])}
						</label>
					);
				})
			) : (
				<p className={css.note}>{t("needAgents")}</p>
			)}
			{agentId && !picked.length && <p className={css.note}>{t("pickAccess")}</p>}
			{choices.length !== suitable.length && <p className={css.note}>{t("webOnly")}</p>}
			{!suitable.length && !canMake && place.kind !== "loading" && (
				<p className={css.note}>{t("askRegistration")}</p>
			)}
			{!forView && !forAgents && !fresh && !problem && !ended && <p className={css.note}>{t("noChanges")}</p>}
			<div className={css.row}>
				{canMake && (
					<Button hierarchy="secondary" onClick={() => make(true)}>
						{t("addRegistration")}
					</Button>
				)}
				<Button hierarchy="tertiary" onClick={refresh}>
					{t("refreshRegistrations")}
				</Button>
			</div>
			{making && (
				<AddThing
					workspace={workspace}
					start={{ kind: Registration.name }}
					onClose={() => make(false)}
					onAdded={(added) => {
						make(false);
						if (added.kind === "thing") setMade(added.thing);
					}}
				/>
			)}
			{forView && forAgents && <p className={css.note}>{t("connectBoth")}</p>}
			{(forView || forAgents) && (
				<SignInResume value="started-here">
					<SignInForm
						key={`${forView}/${forAgents}/${picked.join()}`}
						flow={flowOf(AccountKind)}
						forThing={{
							thing,
							target: "account",
							start: (method, ctx) =>
								manage.startSignIn(
									{ method, agents: forAgents, view: forView, access: forAgents ? [...picked] : [] },
									ctx,
								),
						}}
						name="Google"
						label={t("continue")}
						onDone={async (attempt) => {
							const done = await action.run((ctx) => manage.finishSignIn({ attempt }, ctx));
							if (done.kind === "done") {
								add(false);
								refresh();
							}
						}}
					/>
				</SignInResume>
			)}
			<ErrorLine text={action.error} />
		</>
	);
}

/** Saved grants stay visible and can be disconnected even without the registration plugin. */
export function AccountSettings({
	held,
	readOnly,
	thing,
	wanted,
	workspace,
}: Pick<Account, "held" | "readOnly" | "thing" | "workspace"> & { readonly wanted?: Access }) {
	const { access, email, status, view } = held.data.info;
	const saved = status !== "new" || view !== "off";
	const ended = status === "expired" || view === "expired";
	const manage = readOnly ? undefined : held.can.manage;
	const action = useAction(held);
	const { t } = useMessages(messages);
	const [leaving, leave] = useState(false);
	return (
		<section className={css.panel}>
			{saved && (
				<>
					<div className={css.row}>
						<h2>{email}</h2>
						{manage && !leaving && (
							<Button hierarchy="tertiary" semantic="negative" onClick={() => leave(true)}>
								{t("disconnect")}
							</Button>
						)}
					</div>
					{ended ? <p role="alert">{t("expired")}</p> : <p>{t("savedAccess")}</p>}
					<ul className={css.granted}>
						{view === "connected" && (
							<li>
								<CheckIcon /> {t("viewGranted")}
							</li>
						)}
						{access.map((one) => (
							<li key={one}>
								<CheckIcon /> {t("agentsGranted", t(ACCESS_TEXT[one]))}
							</li>
						))}
					</ul>
					<p className={css.note}>{t("frameNote")}</p>
				</>
			)}
			{manage && (!leaving || !saved) && (
				<Connect
					key={`${email}/${status}/${view}/${access.join()}`}
					info={held.data.info}
					manage={manage}
					thing={thing}
					wanted={wanted}
					workspace={workspace}
				/>
			)}
			{!manage && !saved && <p className={css.note}>{t("connectOther")}</p>}
			{manage && saved && leaving && (
				<div className={css.row}>
					<p>{t("disconnectAsk")}</p>
					<Button
						semantic="negative"
						pending={action.pending}
						onClick={async () => {
							const result = await action.run((ctx) => manage.disconnect({}, ctx));
							if (result.kind === "done") leave(false);
						}}
					>
						{t("disconnect")}
					</Button>
					<Button hierarchy="tertiary" onClick={() => leave(false)}>
						{t("cancel")}
					</Button>
				</div>
			)}
			<ErrorLine text={action.error} />
		</section>
	);
}

/** Google writes its questions in Markdown, of which it uses bold and line breaks. */
const Words = ({ text }: { readonly text: string }) => (
	<p className={css.words}>
		{text.split("**").map((part, at) => {
			const key = `${at}`;
			return at % 2 ? <strong key={key}>{part}</strong> : <Fragment key={key}>{part}</Fragment>;
		})}
	</p>
);

/** Google's question with every choice it offers. `onAnswer` gets an empty choice for one without a no of its own. */
export function Ask({
	account,
	disabled = false,
	onAnswer,
	settled = false,
	question: { choices, message, title },
}: {
	readonly account?: string;
	readonly disabled?: boolean;
	readonly onAnswer: (choice: string) => void;
	readonly question: Question;
	/** Answered: only what it was about stays. */
	readonly settled?: boolean;
}) {
	const { t } = useMessages(messages);
	const no = (value: string) => value.startsWith("DENY");
	return (
		<section className={css.ask} data-framed={title !== ""}>
			<small>{title ? t("googleAsks") : account}</small>
			{message && <Words text={message} />}
			{title && <strong>{title}</strong>}
			{!settled && (
				<div className={css.row}>
					{choices.map(({ label, value }, at) => (
						<Button
							key={value}
							hierarchy={at === 0 ? "primary" : no(value) ? "tertiary" : "secondary"}
							disabled={disabled}
							onClick={() => onAnswer(value)}
						>
							{label}
						</Button>
					))}
					{!choices.some(({ value }) => no(value)) && (
						<Button hierarchy="tertiary" disabled={disabled} onClick={() => onAnswer("")}>
							{t("cancel")}
						</Button>
					)}
				</div>
			)}
		</section>
	);
}
