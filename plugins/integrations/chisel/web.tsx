import { Button, Field, Input, Stack, Text } from "@earendil-works/elanor-react";
import { defineFacet, type InputOf, Translations } from "@earendil-works/pi-roam/v1";
import {
	ConfirmSheet,
	ErrorLine,
	type MakeProps,
	PlugConnectIcon,
	RowNote,
	type ThingSettingsProps,
	thingPage,
	useAction,
	useMakeState,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import { Connection, messages, validServer } from "./contract.ts";

function Make({ onState }: MakeProps<InputOf<typeof Connection>>) {
	const { t } = useMessages(messages);
	useMakeState(onState, () => ({ kind: "ready", input: {} }), []);
	return <RowNote>{t("make")}</RowNote>;
}
const read = ["config", "status"] as const;
type Props = ThingSettingsProps<typeof Connection, typeof read>;
function Form({ held, readOnly }: Props) {
	const { t } = useMessages(messages);
	const action = useAction(held);
	const manage = !readOnly && held.can.manage;
	const { status, config } = held.data;
	const [server, setServer] = useState(config?.server ?? "");
	const [code, setCode] = useState("");
	const [local, setLocal] = useState(config?.local.toString() ?? "");
	const [remote, setRemote] = useState(config?.remote.toString() ?? "");
	const [confirm, ask] = useState(false);
	const ports = +local >= 1024 && +local <= 65535 && +remote >= 1 && +remote <= 65535;
	const save = async () => {
		if (!manage) return;
		setCode("");
		await action.run((ctx) =>
			manage.save({ config: { server: server.trim(), local: +local, remote: +remote }, code: code.trim() }, ctx),
		);
	};
	return (
		<Stack align="stretch" gap="medium">
			{["missing", "denied", "failed", "locked"].includes(status) ? (
				<ErrorLine text={t(status)} />
			) : (
				<output>
					<Text>{t(status)}</Text>
				</output>
			)}
			{manage && (
				<>
					<Field.Root>
						<Field.Label>{t("server")}</Field.Label>
						<Input
							value={server}
							placeholder="https://tunnel.example.org"
							disabled={action.pending || !!config}
							onValueChange={setServer}
						/>
					</Field.Root>
					{!config && (
						<Field.Root>
							<Field.Label>{t("code")}</Field.Label>
							<Input
								type="password"
								autoComplete="new-password"
								value={code}
								onValueChange={setCode}
								disabled={action.pending}
							/>
						</Field.Root>
					)}
					<RowNote>{t("notice")}</RowNote>
					<Field.Root>
						<Field.Label>{t("local")}</Field.Label>
						<Input
							value={local}
							disabled={action.pending}
							maxLength={5}
							inputMode="numeric"
							onValueChange={(v) => {
								if (/^\d*$/.test(v)) setLocal(v);
							}}
						/>
					</Field.Root>
					<Field.Root>
						<Field.Label>{t("remote")}</Field.Label>
						<Input
							value={remote}
							disabled={action.pending}
							maxLength={5}
							inputMode="numeric"
							onValueChange={(v) => {
								if (/^\d*$/.test(v)) setRemote(v);
							}}
						/>
					</Field.Root>
					{local && remote && !ports && <ErrorLine text={t("badPort")} />}
					{server && !validServer(server.trim()) && <ErrorLine text={t("invalid")} />}
					<Button
						disabled={action.pending || (!config && !code.trim()) || !validServer(server.trim()) || !ports}
						onClick={() => void save()}
					>
						{t(config ? "save" : "connect")}
					</Button>
					<ErrorLine text={action.error} />
					{config && (
						<Button hierarchy="secondary" disabled={action.pending} onClick={() => ask(true)}>
							{t("forget")}
						</Button>
					)}
					{confirm && (
						<ConfirmSheet
							title={t("question")}
							text={t("explain")}
							act={t("forget")}
							onClose={() => ask(false)}
							onConfirm={async (ctx) => {
								await manage.disconnect(ctx);
								ask(false);
							}}
						/>
					)}
				</>
			)}
		</Stack>
	);
}
function Settings(props: Props) {
	return <Form key={JSON.stringify([props.thing, props.held.data.config])} {...props} />;
}
export default defineFacet((_, self) => {
	self.contribute(Translations, messages.translations);
	thingPage(self, Connection, {
		icon: PlugConnectIcon,
		title: messages.message("title"),
		configuration: true,
		views: [],
		make: { component: Make },
		settings: { component: Settings, read },
	});
});
