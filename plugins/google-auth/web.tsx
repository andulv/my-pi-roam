import { Button, Field, Stack, TextArea } from "@earendil-works/elanor-react";
import { defineFacet, type InputOf, Translations } from "@earendil-works/pi-roam/v1";
import {
	ActionRow,
	CheckIcon,
	CheckRow,
	ErrorLine,
	KeyIcon,
	LockIcon,
	type MakeProps,
	RowHeading,
	RowList,
	RowNote,
	Sentence,
	slot,
	type ThingSettingsProps,
	thingPage,
	UploadFileIcon,
	useAction,
	useMakeState,
	useMessages,
	ValueRow,
	WarningIcon,
} from "@earendil-works/pi-roam/v1/web";
import { useRef, useState } from "react";
import { NEXT_PATH, Registration } from "./contract.ts";
import { messages } from "./messages.ts";
import css from "./registration.module.css";

const READ = ["clientId", "web", "redirects", "agentMarked"] as const;
type Props = ThingSettingsProps<typeof Registration, typeof READ>;

export default defineFacet((_host, self) => {
	thingPage(self, Registration, {
		title: messages.message("title"),
		icon: KeyIcon,
		configuration: true,
		views: [],
		make: { component: Make },
		settings: { component: Settings, read: READ },
	});
	self.contribute(Translations, messages.translations);
});

/** Keep Pi's editable title step. Without a make part Pi immediately makes one named after the kind. */
function Make({ onState }: MakeProps<InputOf<typeof Registration>>) {
	const { t } = useMessages(messages);
	useMakeState(onState, () => ({ kind: "ready", input: {} }), []);
	return <RowNote>{t("makeHint")}</RowNote>;
}

function Settings({ held, readOnly, thing }: Props) {
	const { t } = useMessages(messages);
	const { clientId, agentMarked, web, redirects } = held.data;
	const manage = !readOnly && held.can.manage;
	if (!clientId && !manage) return <RowNote>{t("empty")}</RowNote>;
	return (
		<>
			{clientId && (
				<RowList>
					<ValueRow
						label={t(web ? "web" : "desktop")}
						description={<code className={css.code}>{clientId}</code>}
					/>
					<ValueRow label={t("marked")} value={t(agentMarked ? "yes" : "no")} />
				</RowList>
			)}
			{manage && <ImportClient key={thing} held={held} manage={manage} />}
			{clientId &&
				(web ? <Redirects marked={agentMarked} registered={redirects} /> : <RowNote>{t("loopback")}</RowNote>)}
			{clientId && web && manage && <EditRedirects key={thing} held={held} manage={manage} />}
		</>
	);
}

type Admin = { held: Props["held"]; manage: NonNullable<Props["held"]["can"]["manage"]> };

function EditRedirects({ held, manage }: Admin) {
	const { t } = useMessages(messages);
	const action = useAction(held);
	const [edit, setEdit] = useState<{ before: string[]; text: string }>();
	const [problem, setProblem] = useState<string>();
	if (!edit)
		return (
			<>
				<Button
					hierarchy="secondary"
					onClick={() => {
						const before = [...held.data.redirects];
						setEdit({ before, text: before.join("\n") });
						setProblem(undefined);
					}}
				>
					{t("edit")}
				</Button>
				{problem === "" && (
					<RowNote Icon={CheckIcon}>
						<output>{t("updated")}</output>
					</RowNote>
				)}
			</>
		);
	const save = async () => {
		const redirects = edit.text
			.split("\n")
			.map((line) => line.trim())
			.filter(Boolean);
		const result = await action.run((ctx) => manage.setRedirects({ before: edit.before, redirects }, ctx));
		if (result.kind === "done") {
			setProblem(result.value.error);
			if (!result.value.error) setEdit(undefined);
		}
	};
	return (
		<Stack align="stretch" gap="small">
			<Field.Root>
				<Field.Label>{t("list")}</Field.Label>
				<TextArea
					data-google-redirects=""
					value={edit.text}
					rows={8}
					disabled={action.pending}
					autoComplete="off"
					spellCheck={false}
					onValueChange={(text: string) => {
						setEdit({ ...edit, text });
						setProblem(undefined);
					}}
				/>
				<Field.Description>{t("listHint")}</Field.Description>
			</Field.Root>
			<ErrorLine text={problem || action.error} />
			<Stack direction="row" gap="small">
				<Button hierarchy="secondary" disabled={action.pending} onClick={() => setEdit(undefined)}>
					{t("cancel")}
				</Button>
				<Button pending={action.pending} onClick={save}>
					{t("save")}
				</Button>
			</Stack>
		</Stack>
	);
}

/** Only the first import declares the mark. A replacement keeps both the mark and the client ID. */
function ImportClient({ held, manage }: Admin) {
	const { t } = useMessages(messages);
	const action = useAction(held);
	const picker = useRef<HTMLInputElement>(null);
	const [marked, setMarked] = useState(false);
	const [problem, setProblem] = useState<string>();
	const replacing = !!held.data.clientId;
	const agentMarked = replacing ? held.data.agentMarked : marked;
	const label = t(replacing ? "replace" : "import");
	const save = async (picked: File) => {
		setProblem(undefined);
		const result = await action.run(async (ctx) => {
			if (picked.size > 32_000) return t("tooLarge");
			let file: Uint8Array;
			try {
				file = new Uint8Array(await picked.arrayBuffer());
			} catch {
				return t("unreadable");
			}
			try {
				return (await manage.setClient({ file, agentMarked }, ctx)).error;
			} finally {
				file.fill(0);
			}
		});
		if (result.kind === "done") setProblem(result.value);
	};
	return (
		<>
			{replacing && <RowNote Icon={WarningIcon}>{t("replaceHint")}</RowNote>}
			<RowList>
				{!replacing && (
					<CheckRow
						label={t("marked")}
						description={t("markHint")}
						checked={marked}
						onChange={setMarked}
						disabled={action.pending}
						data={{ "data-agent-marked": "" }}
					/>
				)}
				<ActionRow
					Icon={UploadFileIcon}
					label={action.pending ? t("importing") : label}
					onChoose={() => picker.current?.click()}
					disabled={action.pending}
				/>
			</RowList>
			<input
				ref={picker}
				type="file"
				hidden
				data-google-client=""
				aria-label={label}
				accept=".json,application/json"
				disabled={action.pending}
				onChange={({ currentTarget }) => {
					const picked = currentTarget.files?.[0];
					currentTarget.value = "";
					if (picked) void save(picked);
				}}
			/>
			<ErrorLine text={problem || action.error} />
			{problem === "" && (
				<RowNote Icon={CheckIcon}>
					<output>{t("saved")}</output>
				</RowNote>
			)}
			{!replacing && (
				<>
					<RowNote Icon={LockIcon}>{t("importHint")}</RowNote>
					<Setup marked={marked} />
				</>
			)}
		</>
	);
}

const CONSOLE = "https://console.cloud.google.com";
const PERSONAL = `${CONSOLE}/auth/overview/personal?apis=ws,wsmcp,tasksmcp&clientType=desktop&isAgent=true`;
const SERVICES = ["drive", "docs", "sheets", "slides"].flatMap((one) => [
	`${one}.googleapis.com`,
	`${one}mcp.googleapis.com`,
]);

function CloudLink({ href, children }: { readonly href: string; readonly children: string }) {
	return (
		<a className={css.link} href={href} target="_blank" rel="noopener noreferrer">
			{children}
		</a>
	);
}

function Setup({ marked }: { readonly marked: boolean }) {
	const { t } = useMessages(messages);
	const apis = marked ? SERVICES.join(",") : "drive.googleapis.com";
	return (
		<>
			<RowHeading>{t("setup")}</RowHeading>
			{marked && (
				<RowNote>
					<Sentence
						text={t("personalHint", slot(0))}
						slots={[
							<CloudLink key="personal" href={PERSONAL}>
								{t("personal")}
							</CloudLink>,
						]}
					/>
				</RowNote>
			)}
			<RowNote>
				<Sentence
					text={t("project", slot(0), slot(1))}
					slots={[
						<CloudLink key="enable" href={`${CONSOLE}/flows/enableapi?apiid=${apis}`}>
							{t(marked ? "enableAgents" : "enable")}
						</CloudLink>,
						<CloudLink key="create" href={`${CONSOLE}/auth/clients/create`}>
							{t("create")}
						</CloudLink>,
					]}
				/>
			</RowNote>
			<RowNote>{t("testing")}</RowNote>
			<RowNote>{t("loopback")}</RowNote>
			<Redirects marked={marked} />
		</>
	);
}

/** Pi Auth's callback is a server-only constant. Show only exact URLs for this origin, not arbitrary file contents. */
function Redirects({ marked, registered }: { readonly marked: boolean; readonly registered?: readonly string[] }) {
	const { t } = useMessages(messages);
	const callback = `${location.origin}/x/pi.auth/callback`;
	const next = location.origin + NEXT_PATH;
	return (
		<>
			{registered ? (
				<RowHeading>{t("addresses")}</RowHeading>
			) : (
				<RowNote>{t(marked ? "webSingle" : "webPair")}</RowNote>
			)}
			<Address address={callback} />
			{!marked && <Address address={next} />}
			{registered &&
				(!registered.includes(callback) ? (
					<RowNote Icon={WarningIcon}>{t("missing")}</RowNote>
				) : (
					!marked && !registered.includes(next) && <RowNote Icon={WarningIcon}>{t("missingNext")}</RowNote>
				))}
		</>
	);
}

function Address({ address }: { readonly address: string }) {
	const { t } = useMessages(messages);
	const copy = useAction();
	const [copied, setCopied] = useState(false);
	return (
		<>
			<RowNote
				end={
					<Button
						density="compact"
						hierarchy="secondary"
						aria-label={t("copyAddress", address)}
						pending={copy.pending}
						onClick={async () => {
							const result = await copy.run(() => navigator.clipboard.writeText(address));
							setCopied(result.kind === "done");
						}}
						onBlur={() => setCopied(false)}
					>
						{t(copied ? "copied" : "copy")}
					</Button>
				}
			>
				<code className={css.code}>{address}</code>
			</RowNote>
			<ErrorLine text={copy.error && t("copyFailed")} />
		</>
	);
}
