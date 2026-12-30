// Connecting: the Pi's OAuth client, an account's access and sign-in, and Google's questions.
import { Button } from "@earendil-works/elanor-react";
import { mayMake, PI_WORKSPACE } from "@earendil-works/pi-roam/v1";
import { flowOf } from "@earendil-works/pi-roam/v1/auth";
import {
	CheckIcon,
	ErrorLine,
	type ThingSettingsProps,
	useAction,
	useLinks,
	useMakeIn,
	useMessages,
	useWorkspace,
} from "@earendil-works/pi-roam/v1/web";
import { SignInForm } from "@earendil-works/pi-roam/v1/web/auth";
import { Fragment, type ReactNode, useMemo, useState } from "react";
import { AccountKind, type ClientKind, NEXT_PATH, type Use } from "./contract.ts";
import css from "./google.module.css";
import type { Question } from "./mcp.ts";
import { messages } from "./messages.ts";
import { ACCESS_NAMES, type Access } from "./services.ts";

type Account = ThingSettingsProps<typeof AccountKind, readonly ["info"]>;

const ACCESS_TEXT = {
	drive: "accessDrive",
	docs: "accessDocs",
	sheets: "accessSheets",
	slides: "accessSlides",
	organize: "accessOrganize",
} as const satisfies Record<Access, string>;

/** What an account may do, and its sign-in: the first time, to add access, and after Google ended it. */
export function Connect({
	held,
	onDone,
	thing,
	wanted,
}: Pick<Account, "held" | "thing"> & {
	readonly onDone?: () => void;
	/** Ticked already, besides what is by default. */
	readonly wanted?: Access;
}) {
	const { access, ready, status, view } = held.data.info;
	/** The view's own sign-in is part of this one wherever it is missing. */
	const forView = view === "new" || view === "expired";
	const manage = held.can.manage;
	const action = useAction(held);
	const { t } = useMessages(messages);
	const [picked, pick] = useState<readonly Access[]>(
		// What agents have stays as it is while only the view is signed in.
		forView && status === "connected" && !wanted
			? access
			: ACCESS_NAMES.filter((one) => one !== "organize" || one === wanted),
	);
	const forAgents =
		ready && (status === "connected" ? picked.some((one) => !access.includes(one)) : picked.length > 0);
	const forThing = useMemo(
		() =>
			manage && {
				thing,
				target: "account",
				start: (method: string, context: Parameters<typeof manage.startSignIn>[1]) =>
					manage.startSignIn({ method, access: [...picked] }, context),
			},
		[manage, picked, thing],
	);
	if (!forThing) return <p className={css.note}>{t("connectOther")}</p>;
	return (
		<section className={css.panel}>
			<h2>{t(status === "new" || forView ? "connectTitle" : "addTitle")}</h2>
			{(status === "expired" || view === "expired") && <p role="alert">{t("expired")}</p>}
			{view !== "off" && (
				<>
					<h3>{t("forYou")}</h3>
					<p>{forView ? t("viewAccess") : t("granted", t("viewAccess"))}</p>
				</>
			)}
			{ready && (
				<>
					{view === "off" ? <p>{t("connectAsk")}</p> : <h3>{t("forAgents")}</h3>}
					{ACCESS_NAMES.map((one) => {
						const granted = access.includes(one);
						return (
							<label key={one} className={css.check}>
								<input
									type="checkbox"
									checked={granted || picked.includes(one)}
									disabled={granted}
									onChange={({ target }) =>
										pick(target.checked ? [...picked, one] : picked.filter((other) => other !== one))
									}
								/>
								{granted ? t("granted", t(ACCESS_TEXT[one])) : t(ACCESS_TEXT[one])}
							</label>
						);
					})}
				</>
			)}
			<p className={css.note}>{t("connectNote")}</p>
			{(forView || forAgents) && (
				<SignInForm
					flow={flowOf(AccountKind)}
					forThing={forThing}
					name="Google"
					label={t("continue")}
					onDone={async (attempt) => {
						const done = await action.run((ctx) => manage!.finishSignIn({ attempt }, ctx));
						if (done.kind === "done") onDone?.();
					}}
				/>
			)}
			<ErrorLine text={action.error} />
		</section>
	);
}

/** An account's Settings: whose it is, what it may do, more access, and the way out. */
export function AccountSettings({
	held,
	readOnly,
	thing,
	wanted,
}: Pick<Account, "held" | "readOnly" | "thing"> & { readonly wanted?: Access }) {
	const { access, email, ready, status, view } = held.data.info;
	const ended = status === "expired" || view === "expired";
	/** Connected as far as this Pi can: agents, and the view where it has a client. */
	const partly = status !== "connected" || view === "new";
	const manage = readOnly ? undefined : held.can.manage;
	const action = useAction(held);
	const { t } = useMessages(messages);
	const [adding, add] = useState(wanted !== undefined && !access.includes(wanted));
	const [leaving, leave] = useState(false);
	if (!ready && view === "off") return <p className={css.note}>{t("notReady")}</p>;
	if (status === "new" && (view === "off" || view === "new")) return <Connect held={held} thing={thing} />;
	return (
		<section className={css.panel}>
			<h2>{email}</h2>
			{ended ? <p role="alert">{t("expired")}</p> : <p>{t("connected")}</p>}
			<ul className={css.granted}>
				{view === "connected" && (
					<li>
						<CheckIcon /> {t("viewGranted")}
					</li>
				)}
				{access.map((one) => (
					<li key={one}>
						<CheckIcon /> {view === "off" ? t(ACCESS_TEXT[one]) : t("agentsGranted", t(ACCESS_TEXT[one]))}
					</li>
				))}
			</ul>
			<p className={css.note}>{t("frameNote")}</p>
			{manage &&
				(adding || ended ? (
					<Connect held={held} thing={thing} onDone={() => add(false)} {...(wanted ? { wanted } : {})} />
				) : (
					(partly || access.length < ACCESS_NAMES.length) && (
						<Button hierarchy="secondary" onClick={() => add(true)}>
							{t("addAccess")}
						</Button>
					)
				))}
			{manage && leaving && (
				<div className={css.row}>
					<p>{t("disconnectAsk")}</p>
					<Button
						semantic="negative"
						pending={action.pending}
						onClick={() => action.run((ctx) => manage.disconnect({}, ctx))}
					>
						{t("disconnect")}
					</Button>
					<Button hierarchy="tertiary" onClick={() => leave(false)}>
						{t("cancel")}
					</Button>
				</div>
			)}
			{manage && !leaving && (
				<Button hierarchy="tertiary" semantic="negative" onClick={() => leave(true)}>
					{t("disconnect")}
				</Button>
			)}
			<ErrorLine text={action.error} />
		</section>
	);
}

/** Google's page for one person's client: the type and the mark for agents are chosen there already. */
const PERSONAL =
	"https://console.cloud.google.com/auth/overview/personal?apis=ws,wsmcp,tasksmcp&clientType=desktop&isAgent=true";
const TEAM = "https://console.cloud.google.com/auth/clients/create";
const APIS = ["drive", "docs", "sheets", "slides"].flatMap((one) => [
	`${one}.googleapis.com`,
	`${one}mcp.googleapis.com`,
]);
const ENABLE = `https://console.cloud.google.com/flows/enableapi?apiid=${APIS.join(",")}`;
/** Where Pi catches a browser that comes back (`OAUTH_CALLBACK_PATH`, which only server code can import). */
const RETURN = "/x/pi.auth/callback";
/** Where the view's client returns to, on the way to the one for agents. */
const NEXT = NEXT_PATH;

/** CatHerder's setup registers this one, besides those of its public hosts. */
const CATHERDER_RETURN = "http://localhost:5274/signin-google";

const Out = ({ children, href }: { readonly children: ReactNode; readonly href: string }) => (
	<a href={href} target="_blank" rel="noopener noreferrer">
		{children}
	</a>
);

type ClientProps = Pick<ThingSettingsProps<typeof ClientKind, readonly ["client", "view"]>, "held" | "readOnly">;

/** Setting up the clients, once for the Pi: the one for agents, which also signs people in, and the Drive view's. */
export function Setup({ held, readOnly }: ClientProps) {
	const { client, view } = held.data;
	const { t } = useMessages(messages);
	const manage = !readOnly && held.can.manage !== undefined;
	const steps = manage && (
		<>
			<p>{t("clientIntro")}</p>
			<h3>{t("clientPersonalTitle")}</h3>
			<p>
				{t("clientPersonal")} <Out href={PERSONAL}>{t("clientOpenPersonal")}</Out>
			</p>
			<h3>{t("clientTeamTitle")}</h3>
			<p>
				{t("clientTeam")} <Out href={ENABLE}>{t("clientEnable")}</Out>
				{" · "}
				<Out href={TEAM}>{t("clientOpenTeam")}</Out>
			</p>
			<ul>
				<li>{t("clientDesktop")}</li>
				{location.protocol === "https:" && <li>{t("clientWeb", location.origin + RETURN)}</li>}
				<li>{t("clientAgent")}</li>
			</ul>
			<ClientFile held={held} use="agents" />
		</>
	);
	const viewSteps = manage && (
		<>
			<p>
				{t("viewClientSteps")} <Out href={TEAM}>{t("clientOpenTeam")}</Out>
			</p>
			<ul>
				<li>{t("viewClientWeb")}</li>
				{[RETURN, NEXT].map((path) => (
					<li key={path}>
						<code>{location.origin + path}</code>
					</li>
				))}
				<li>{t("viewClientAgent")}</li>
			</ul>
			<ClientFile held={held} use="view" />
		</>
	);
	if (!client)
		return (
			<section className={css.panel}>
				<p>{t("clientNone")}</p>
				{steps}
			</section>
		);
	return (
		<section className={css.panel}>
			<h2 className={css.ready}>
				<CheckIcon /> {t("clientReady")}
			</h2>
			<p className={css.note}>{t("clientSet", client)}</p>
			<NewAccount />
			{manage && (
				<details>
					<summary>{t("clientChange")}</summary>
					<div className={css.steps}>
						<p>{t("clientReplace")}</p>
						{steps}
					</div>
				</details>
			)}
			<h2 className={view ? css.ready : undefined}>
				{view && <CheckIcon />} {t(view ? "viewClientReady" : "viewClientTitle")}
			</h2>
			{view ? (
				<>
					<p className={css.note}>{t("clientSet", view)}</p>
					{manage && (
						<details>
							<summary>{t("clientChange")}</summary>
							<div className={css.steps}>
								<p>{t("clientReplace")}</p>
								{viewSteps}
							</div>
						</details>
					)}
				</>
			) : (
				<>
					<p>{t("viewClientWhy")}</p>
					{viewSteps}
				</>
			)}
		</section>
	);
}

/** Takes a client: the file Google offers for it, or what a person types of one. */
function ClientFile({ held, use }: Pick<ClientProps, "held"> & { readonly use: Use }) {
	const action = useAction(held);
	const { t } = useMessages(messages);
	const [problem, setProblem] = useState("");
	const set = async (file: string) => {
		setProblem("");
		const done = await action.run((ctx) => held.can.manage!.setClient({ file: file.slice(0, 10_000), use }, ctx));
		if (done.kind === "done") setProblem(done.value.error);
		return done.kind === "done" && done.value.error === "";
	};
	return (
		<>
			<label className={css.upload}>
				{t("clientDrop")}
				<input
					type="file"
					accept=".json,application/json"
					data-use={use}
					disabled={action.pending}
					onChange={async ({ target }) => {
						const file = await target.files?.[0]?.text();
						target.value = "";
						if (file !== undefined) await set(file);
					}}
				/>
			</label>
			<ErrorLine text={problem || action.error} />
			<details>
				<summary>{t("clientExisting")}</summary>
				<form
					className={css.existing}
					onSubmit={async (event) => {
						event.preventDefault();
						const form = event.currentTarget;
						const given = new FormData(form);
						const field = (name: string) => String(given.get(name) ?? "").trim();
						// As Google's own file names them.
						const web = {
							client_id: field("id"),
							client_secret: field("secret"),
							redirect_uris:
								use === "agents" ? [field("redirect")] : [RETURN, NEXT].map((path) => location.origin + path),
						};
						if (await set(JSON.stringify({ web }))) form.reset();
					}}
				>
					{use === "agents" && <p className={css.note}>{t("clientExistingNote")}</p>}
					<label>
						{t("clientId")}
						<input name="id" required autoComplete="off" placeholder="….apps.googleusercontent.com" />
					</label>
					<label>
						{t("clientSecret")}
						<input name="secret" type="password" required autoComplete="off" />
					</label>
					{use === "agents" && (
						<>
							<label>
								{t("clientRedirect")}
								<input name="redirect" type="url" required defaultValue={CATHERDER_RETURN} />
							</label>
							<p className={css.note}>{t("clientRedirectNote")}</p>
						</>
					)}
					<Button type="submit" pending={action.pending}>
						{t("clientUse")}
					</Button>
				</form>
			</details>
		</>
	);
}

/** The next step after the client: an account in Global, for whoever may make one there. */
function NewAccount() {
	const { t } = useMessages(messages);
	const hold = useWorkspace(PI_WORKSPACE, ["info", "makes"]);
	const place = hold.kind === "ready" ? hold.held : undefined;
	const action = useAction(place);
	const makeIn = useMakeIn();
	const links = useLinks();
	if (!place || !mayMake(place.data.makes, AccountKind)) return null;
	const { workspace } = place.data.info;
	return (
		<>
			<Button
				pending={action.pending}
				onClick={async () => {
					const made = await action.run((ctx) =>
						makeIn(workspace, AccountKind, { name: t("account"), input: {} }, ctx),
					);
					if (made.kind === "done") links.open({ kind: "thing", workspace, thing: made.value.thing });
				}}
			>
				{t("connectAccount")}
			</Button>
			<p className={css.note}>{t("connectWhere")}</p>
			<ErrorLine text={action.error} />
		</>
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
