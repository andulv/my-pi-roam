import { Button, Field, Input, Stack, Text } from "@earendil-works/elanor-react";
import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import {
	ConfirmSheet,
	ErrorLine,
	PlugConnectIcon,
	RowNote,
	type ThingSettingsProps,
	thingPage,
	useAction,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import { type Config, messages, Settings, validForwards, validServer } from "./contract.ts";
import css from "./page.module.css";

const read = ["config", "status"] as const;
type Props = ThingSettingsProps<typeof Settings, typeof read>;
function row(name: string, local?: number, remote?: number) {
	return { id: crypto.randomUUID(), name, local: local?.toString() ?? "", remote: remote?.toString() ?? "" };
}
function Form({ held, readOnly }: Props) {
	const { t } = useMessages(messages);
	const action = useAction(held);
	const manage = !readOnly && held.can.manage;
	const { status, config } = held.data;
	const [server, setServer] = useState(config?.server ?? "");
	const [code, setCode] = useState("");
	const [rows, setRows] = useState(
		() => config?.forwards.map((r) => row(r.name, r.local, r.remote)) ?? [row("chisel0")],
	);
	const [confirm, ask] = useState(false);
	const disabled = !manage || action.pending;
	const forwards: Config["forwards"] = rows.map(({ name, local, remote }) => ({
		name: name.trim(),
		local: Number(local),
		remote: Number(remote),
	}));
	const add = () => {
		let n = 0;
		while (rows.some((r) => r.name === `chisel${n}`)) n++;
		setRows([...rows, row(`chisel${n}`)]);
	};
	const save = async () => {
		if (!manage) return;
		setCode("");
		await action.run((ctx) => manage.save({ config: { server: server.trim(), forwards }, code: code.trim() }, ctx));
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
			{!config && <RowNote>{t("setup")}</RowNote>}
			<Field.Root>
				<Field.Label>{t("server")}</Field.Label>
				<Input
					value={server}
					placeholder="https://tunnel.example.org"
					disabled={disabled || !!config}
					onValueChange={setServer}
				/>
			</Field.Root>
			{!config && manage && (
				<Field.Root>
					<Field.Label>{t("code")}</Field.Label>
					<Input
						type="password"
						autoComplete="new-password"
						value={code}
						onValueChange={setCode}
						disabled={disabled}
					/>
				</Field.Root>
			)}
			{rows.map((r) => (
				<div className={css.forward} key={r.id}>
					{(["name", "local", "remote"] as const).map((key) => (
						<Field.Root key={key}>
							<Field.Label>{t(key)}</Field.Label>
							<Input
								value={r[key]}
								disabled={disabled}
								maxLength={key === "name" ? 64 : 5}
								inputMode={key === "name" ? "text" : "numeric"}
								onValueChange={(value) => {
									if (key === "name" || /^\d*$/.test(value))
										setRows(rows.map((other) => (other === r ? { ...r, [key]: value } : other)));
								}}
							/>
						</Field.Root>
					))}
					{manage && rows.length > 1 && (
						<Button
							density="compact"
							hierarchy="tertiary"
							disabled={disabled}
							onClick={() => setRows(rows.filter((other) => other !== r))}
						>
							{t("remove")}
						</Button>
					)}
				</div>
			))}
			{manage && (
				<>
					<Button hierarchy="secondary" disabled={disabled || rows.length >= 32} onClick={add}>
						{t("add")}
					</Button>
					<RowNote>{t("notice")}</RowNote>
					{rows.every((r) => r.local && r.remote) && !validForwards(forwards) && (
						<ErrorLine text={t("badForward")} />
					)}
					{server && !validServer(server.trim()) && <ErrorLine text={t("invalid")} />}
					<Button
						disabled={
							disabled || (!config && !code.trim()) || !validServer(server.trim()) || !validForwards(forwards)
						}
						onClick={() => void save()}
					>
						{t(config ? "save" : "connect")}
					</Button>
					<ErrorLine text={action.error} />
					{config && (
						<Button hierarchy="secondary" disabled={disabled} onClick={() => ask(true)}>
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
function Page(props: Props) {
	return <Form key={JSON.stringify(props.held.data.config)} {...props} />;
}
export default defineFacet((_, self) => {
	self.contribute(Translations, messages.translations);
	thingPage(self, Settings, {
		icon: PlugConnectIcon,
		title: messages.message("title"),
		configuration: true,
		views: [],
		settings: { component: Page, read },
	});
});
