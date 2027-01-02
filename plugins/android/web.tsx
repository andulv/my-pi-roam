import { Button, Field, IconButton, Input, Stack, Tabs, Text } from "@earendil-works/elanor-react";
import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import {
	ConfirmSheet,
	ErrorLine,
	OpenInNewIcon,
	PlugConnectIcon,
	RefreshIcon,
	RowNote,
	SettingsIcon,
	type ThingSettingsProps,
	type ThingViewProps,
	thingPage,
	useAction,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import css from "./android.module.css";
import { credentials, endpoint, fingerprint, webUrl } from "./connection.ts";
import { AndroidView, Device, framePath, messages, type Status } from "./contract.ts";

const READ = ["connection"] as const;
type Props = ThingViewProps<typeof Device, typeof READ>;
function Settings({ thing, held, readOnly }: ThingSettingsProps<typeof Device, typeof READ>) {
	return <Connection key={thing} held={held} readOnly={readOnly} />;
}

function Phone({ thing, held }: Props) {
	return <DevicePage key={thing} held={held} />;
}

function DevicePage({ held }: Pick<Props, "held">) {
	const { t } = useMessages(messages);
	const [reload, refresh] = useState(0);
	const current = held.data.connection;
	const [tab, select] = useState(!current ? "settings" : current.host === "chisel" ? "native" : "browser");

	// Browser navigation is separate from the server-side API, including its login.
	const url = current && webUrl(current.host);
	return (
		<Tabs.Root value={tab} onValueChange={(value) => select(String(value))} className={css.page}>
			<header className={css.toolbar}>
				<Tabs.List aria-label={t("title")}>
					<Tabs.Tab value="browser">{t("browser")}</Tabs.Tab>
					<Tabs.Tab value="native">{t("native")}</Tabs.Tab>
					<Tabs.Tab value="settings" aria-label={t("settings")} title={t("settings")}>
						<SettingsIcon />
					</Tabs.Tab>
					<Tabs.Indicator />
				</Tabs.List>
				{tab === "browser" && url && (
					<>
						<IconButton
							aria-label={t("reload")}
							title={t("reload")}
							hierarchy="tertiary"
							density="compact"
							onClick={() => refresh((n) => n + 1)}
						>
							<RefreshIcon />
						</IconButton>
						<IconButton
							aria-label={t("separate")}
							title={t("separate")}
							hierarchy="tertiary"
							density="compact"
							onClick={() => window.open(url, "_blank", "noopener,noreferrer")}
						>
							<OpenInNewIcon />
						</IconButton>
					</>
				)}
			</header>
			<Tabs.Panel value="browser" className={css.panel} keepMounted>
				{url ? (
					<iframe
						key={`${url}:${current?.pin}:${reload}`}
						className={css.frame}
						title={t("browser")}
						src={`${framePath}/${current.host}`}
						referrerPolicy="no-referrer"
						allow="fullscreen; clipboard-write; local-network-access; local-network"
					/>
				) : (
					<div className={css.content}>
						<RowNote>{t(current ? "privateTunnel" : "notSet")}</RowNote>
					</div>
				)}
			</Tabs.Panel>
			<Tabs.Panel value="native" className={css.panel} keepMounted>
				<div className={css.content}>
					<DeviceStatus key={`${current?.host}:${current?.pin}`} held={held} />
				</div>
			</Tabs.Panel>
			<Tabs.Panel value="settings" className={css.panel}>
				<div className={css.content}>
					<Connection
						held={held}
						readOnly={false}
						onSaved={(host) => select(webUrl(host) ? "browser" : "native")}
					/>
				</div>
			</Tabs.Panel>
		</Tabs.Root>
	);
}

function DeviceStatus({ held }: Pick<Props, "held">) {
	const { t } = useMessages(messages);
	const action = useAction(held);
	const manage = held.can.manage;
	const [status, report] = useState<Status>();
	const current = held.data.connection;
	const target = current && endpoint(current.host);
	if (!target || !manage) return <RowNote>{t("notSet")}</RowNote>;
	async function check() {
		if (!manage || action.pending) return;
		report(undefined);
		const result = await action.run((ctx) => manage.check({}, ctx));
		if (result.kind === "done") report(result.value);
	}
	return (
		<Stack align="stretch" gap="small">
			<RowNote>{t("linked", `${target.host}:${target.port}`)}</RowNote>
			<Button hierarchy="secondary" disabled={action.pending} onClick={() => void check()}>
				{t("test")}
			</Button>
			<ErrorLine text={action.error} />
			{status && (
				<Stack gap="xxSmall" align="stretch">
					<Text>{t("device", status.name, status.ms)}</Text>
					<RowNote>{t("battery", status.battery, status.space)}</RowNote>
					<RowNote>{t("access", status.access.join(", "))}</RowNote>
					<RowNote>{t("features", status.features.join(", "))}</RowNote>
				</Stack>
			)}
		</Stack>
	);
}

function Connection({
	held,
	readOnly,
	onSaved,
}: {
	held: Props["held"];
	readOnly: boolean;
	onSaved?: (host: string) => void;
}) {
	const { t } = useMessages(messages);
	const action = useAction(held);
	const current = held.data.connection;
	const manage = readOnly ? undefined : held.can.manage;
	const [host, address] = useState(current?.host ?? "chisel");
	const [pin, certificate] = useState(current?.pin ?? "");
	const [id, client] = useState("");
	const [token, secret] = useState("");
	const [confirm, ask] = useState(false);
	const login = credentials(id, token);
	const target = endpoint(host.trim());
	const ready = target && fingerprint(pin) && login;
	const save = async () => {
		if (!manage || action.pending || !ready || !login || !target) return;
		const result = await action.run((ctx) =>
			manage.save({ ...login, host: target.host, pin: fingerprint(pin) }, ctx),
		);
		if (result.kind === "done") {
			client("");
			secret("");
			onSaved?.(target.host);
		}
	};
	const currentTarget = current && endpoint(current.host);
	return (
		<Stack align="stretch" gap="small">
			<RowNote>{currentTarget ? t("linked", `${currentTarget.host}:${currentTarget.port}`) : t("empty")}</RowNote>
			{manage && (
				<>
					{current && current.host !== "chisel" && (
						<>
							<Button
								hierarchy="secondary"
								disabled={action.pending}
								onClick={async () => {
									const result = await action.run((ctx) => manage.switchToTunnel({}, ctx));
									if (result.kind === "done") {
										address("chisel");
										client("");
										secret("");
										onSaved?.("chisel");
									}
								}}
							>
								{t("tunnel")}
							</Button>
							<RowNote>{t("tunnelHint")}</RowNote>
						</>
					)}
					<RowNote>{t("privacy")}</RowNote>
					<Field.Root>
						<Field.Label>{t("host")}</Field.Label>
						<Input value={host} onValueChange={address} disabled={action.pending} />
					</Field.Root>
					<RowNote>{t("hostHint")}</RowNote>
					<Field.Root>
						<Field.Label>{t("pin")}</Field.Label>
						<Input value={pin} onValueChange={certificate} disabled={action.pending} />
					</Field.Root>
					<RowNote>{t("pinHint")}</RowNote>
					<RowNote>{t("hint")}</RowNote>
					<Field.Root>
						<Field.Label>{t("id")}</Field.Label>
						<Input
							type="password"
							autoComplete="new-password"
							value={id}
							onValueChange={client}
							disabled={action.pending}
						/>
					</Field.Root>
					<Field.Root>
						<Field.Label>{t("secret")}</Field.Label>
						<Input
							type="password"
							autoComplete="new-password"
							value={token}
							onValueChange={secret}
							disabled={action.pending}
						/>
					</Field.Root>
					{token && !ready && <RowNote>{t("invalid")}</RowNote>}
					<Button disabled={action.pending || !ready} onClick={() => void save()}>
						{t(current ? "replace" : "save")}
					</Button>
					<ErrorLine text={action.error} />
					{current && (
						<Button hierarchy="secondary" disabled={action.pending} onClick={() => ask(true)}>
							{t("remove")}
						</Button>
					)}
					{confirm && (
						<ConfirmSheet
							title={t("question")}
							text={t("forget")}
							act={t("remove")}
							onClose={() => ask(false)}
							onConfirm={async (ctx) => {
								await manage.disconnect(ctx);
								ask(false);
								client("");
								secret("");
								certificate("");
							}}
						/>
					)}
				</>
			)}
		</Stack>
	);
}
export default defineFacet((_host, self) => {
	self.contribute(Translations, messages.translations);
	thingPage(self, Device, {
		title: messages.message("title"),
		icon: PlugConnectIcon,
		views: [
			{
				id: AndroidView,
				title: messages.message("title"),
				area: "main",
				component: Phone,
				keepMounted: true,
				read: READ,
			},
		],
		settings: { component: Settings, read: READ },
	});
});
