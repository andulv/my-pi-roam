import { Button, Field, Input, Stack } from "@earendil-works/elanor-react";
import { defineFacet, type InputOf, Translations } from "@earendil-works/pi-roam/v1";
import { flowOf } from "@earendil-works/pi-roam/v1/auth";
import {
	ErrorLine,
	KeyIcon,
	type MakeProps,
	RowHeading,
	RowList,
	RowNote,
	type ThingSettingsProps,
	thingPage,
	useAction,
	useMakeState,
	useMessages,
	ValueRow,
} from "@earendil-works/pi-roam/v1/web";
import { SignInForm, SignInResume } from "@earendil-works/pi-roam/v1/web/auth";
import { useRef, useState } from "react";
import { Registration } from "./contract.ts";
import { messages } from "./messages.ts";
import css from "./registration.module.css";
import { guid, secretProblem } from "./validation.ts";

const READ = ["clientId"] as const;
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
	const { clientId } = held.data;
	const manage = !readOnly && held.can.manage;
	if (!clientId && !manage) return <RowNote>{t("empty")}</RowNote>;
	return (
		<>
			{clientId && (
				<RowList>
					<ValueRow label={t("application")} description={<code className={css.code}>{clientId}</code>} />
				</RowList>
			)}
			{manage && (
				<>
					<RowHeading>{t("setup")}</RowHeading>
					<RowNote>{t("redirect")}</RowNote>
					<Address address={`${location.origin}/x/pi.auth/callback`} />
					<RowNote>{t("permissions")}</RowNote>
					<Verify key={thing} held={held} thing={thing} manage={manage} />
				</>
			)}
		</>
	);
}
function Verify({
	held,
	thing,
	manage,
}: Pick<Props, "held" | "thing"> & { manage: NonNullable<Props["held"]["can"]["manage"]> }) {
	const { t } = useMessages(messages);
	const action = useAction(held);
	const [input, setId] = useState("");
	const [error, fail] = useState<string>();
	const [issue, warn] = useState<string>();
	const [version, change] = useState(0);
	const secretField = useRef<HTMLInputElement>(null);
	const saved = held.data.clientId;
	const id = saved || input.trim().toLowerCase();
	const valid = guid.test(id) && issue === "";
	return (
		<Stack align="stretch" gap="small">
			{saved ? (
				<RowNote>{t("rotateHint")}</RowNote>
			) : (
				<Field.Root>
					<Field.Label>{t("application")}</Field.Label>
					<Input
						name="id"
						autoComplete="off"
						spellCheck={false}
						value={input}
						disabled={action.pending}
						onValueChange={(value) => {
							setId(value);
							fail(undefined);
						}}
					/>
					<ErrorLine text={id && !guid.test(id) ? t("invalidId") : undefined} />
				</Field.Root>
			)}
			<Field.Root>
				<Field.Label>{t("secret")}</Field.Label>
				<Input
					type="password"
					name="secret"
					ref={secretField}
					autoComplete="off"
					disabled={action.pending}
					onValueChange={(raw) => {
						const value = raw.trim();
						fail(undefined);
						change((n) => n + 1);
						warn(value ? secretProblem(value) : undefined);
					}}
				/>
				<Field.Description>{t("secretHint")}</Field.Description>
				<ErrorLine text={issue} />
			</Field.Root>
			<RowNote>{t("verifyHint")}</RowNote>
			{valid ? (
				<SignInResume value="started-here">
					<SignInForm
						key={`${id}:${version}`}
						name="Microsoft"
						label={t("save")}
						flow={flowOf(Registration)}
						forThing={{ thing, target: "registration", start: (_, ctx) => manage.startCheck({ id }, ctx) }}
						onDone={async (attempt) => {
							const field = secretField.current;
							if (!field?.value) return;
							const secret = new TextEncoder().encode(field.value.trim());
							field.value = "";
							warn(undefined);
							try {
								const result = await action.run((ctx) => manage.setClient({ id, attempt, secret }, ctx));
								if (result.kind === "done") fail(result.value.error);
							} finally {
								secret.fill(0);
							}
						}}
					/>
				</SignInResume>
			) : (
				<Button disabled pending={action.pending}>
					{t("save")}
				</Button>
			)}
			<ErrorLine text={error || action.error} />
			{error === "" && <RowNote>{t("saved")}</RowNote>}
		</Stack>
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
