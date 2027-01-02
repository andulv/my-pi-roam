import { Button, Field, IconButton, Input, SegmentedControl, Stack, Tabs } from "@earendil-works/elanor-react";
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
import { useCallback, useEffect, useState } from "react";
import css from "./android.module.css";
import { credentials, fingerprint, lan, origin, webUrl } from "./connection.ts";
import { AndroidView, type Choices, Device, framePath, messages } from "./contract.ts";
import { Native } from "./native.tsx";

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
	const [tab, select] = useState(!current ? "settings" : "native");

	// Browser navigation is separate from the server-side API, including its login.
	const { overlap, error } = useAction(held);
	const manage = held.can.manage;
	const [frame, setFrame] = useState<{ address: string; authority: string }>();
	const address = current?.host;
	const browser = useCallback(() => {
		if (!manage || !address?.startsWith("https://")) return;
		void overlap((ctx) => manage.browser({}, ctx)).then((r) =>
			setFrame(r.kind === "done" ? { address, authority: r.value } : undefined),
		);
	}, [manage, address, overlap]);
	useEffect(() => browser(), [browser]);
	const authority = frame && frame.address === address ? frame.authority : undefined;
	const url = authority && webUrl(authority);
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
							onClick={() => {
								browser();
								refresh((n) => n + 1);
							}}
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
						src={`${framePath}/${authority}`}
						referrerPolicy="no-referrer"
						allow="fullscreen; clipboard-write; local-network-access; local-network"
					/>
				) : (
					<div className={css.content}>
						{error ? (
							<ErrorLine text={error} />
						) : (
							<RowNote>
								{!current ? t("notSet") : current.host.startsWith("chisel:") ? t("privateTunnel") : null}
							</RowNote>
						)}
					</div>
				)}
			</Tabs.Panel>
			<Tabs.Panel value="native" className={css.panel}>
				{tab === "native" &&
					(current && held.can.manage ? (
						<Native key={`${current.host}:${current.pin}`} held={held} manage={held.can.manage} />
					) : (
						<RowNote>{t("notSet")}</RowNote>
					))}
			</Tabs.Panel>
			<Tabs.Panel value="settings" className={css.panel}>
				<div className={css.content}>
					<Connection held={held} readOnly={false} onSaved={() => select("native")} />
				</div>
			</Tabs.Panel>
		</Tabs.Root>
	);
}

function problem(choices: Choices | undefined, connection: string) {
	if (!choices) return;
	if (choices.provider === "missing") return "chiselMissing";
	if (choices.provider === "unavailable") return "chiselUnavailable";
	if (!choices.items.length) return "noForwards";
	if (!connection) return;
	const selected = choices.items.find((r) => r.id === connection);
	if (!selected) return "forwardMissing";
	if (!selected.online) return "forwardOffline";
}
function Connection({ held, readOnly, onSaved }: { held: Props["held"]; readOnly: boolean; onSaved?: () => void }) {
	const { t } = useMessages(messages);
	const action = useAction(held);
	const current = held.data.connection;
	const manage = readOnly ? undefined : held.can.manage;
	const [mode, choose] = useState(current?.host.startsWith("chisel:") ? "chisel" : "lan");
	const [address, setAddress] = useState(current?.host.startsWith("https://") ? current.host : "");
	const savedId = current?.host.startsWith("chisel:") ? current.host.slice("chisel:".length) : "";
	const [connection, pick] = useState(savedId);
	const [choices, setChoices] = useState<Choices>();
	const { overlap, pending, error } = useAction(held);
	const refresh = useCallback(() => {
		if (!manage || mode !== "chisel") return;
		void overlap((ctx) => manage.tunnels({}, ctx)).then((r) => setChoices(r.kind === "done" ? r.value : undefined));
	}, [manage, mode, overlap]);
	useEffect(() => refresh(), [refresh]);
	const selected = choices?.items.find((r) => r.id === connection);
	const warning = problem(choices, connection);
	const linked = savedId ? (choices?.items.find((r) => r.id === savedId)?.name ?? t("chisel")) : current?.host;
	const [pin, certificate] = useState(current?.pin ?? "");
	const [id, client] = useState("");
	const [token, secret] = useState("");
	const [confirm, ask] = useState(false);
	const login = credentials(id, token);
	const reuse = current && !id && !token && fingerprint(pin) === current.pin;
	const target = lan(address);
	const host =
		mode === "lan" ? target && origin(target) : !pending && selected?.online ? `chisel:${selected.id}` : undefined;
	const ready = host && fingerprint(pin) && (reuse ? host !== current.host : login);
	const save = async () => {
		if (!manage || !ready || !host) return;
		const result = await action.run((ctx) =>
			login ? manage.save({ ...login, host, pin: fingerprint(pin) }, ctx) : manage.switchConnection({ host }, ctx),
		);
		if (result.kind === "done") {
			client("");
			secret("");
			onSaved?.();
		}
	};
	return (
		<Stack align="stretch" gap="small">
			<RowNote>{linked ? t("linked", linked) : t("empty")}</RowNote>
			{manage && (
				<>
					<SegmentedControl.Root
						aria-label={t("transport")}
						disabled={action.pending}
						value={[mode]}
						onValueChange={(v) => {
							if (v[0]) choose(v[0]);
						}}
					>
						<SegmentedControl.Item value="lan">{t("lan")}</SegmentedControl.Item>
						<SegmentedControl.Item value="chisel">{t("chisel")}</SegmentedControl.Item>
					</SegmentedControl.Root>
					{mode === "lan" ? (
						<>
							<Field.Root>
								<Field.Label>{t("host")}</Field.Label>
								<Input
									value={address}
									onValueChange={setAddress}
									placeholder="https://phone.local:8443"
									disabled={action.pending}
								/>
							</Field.Root>
							<RowNote>{t("hostHint")}</RowNote>
							{address && !target && <ErrorLine text={t("lanOnly")} />}
						</>
					) : (
						<>
							<div className={css.picker}>
								<label>
									{t("forward")}
									<select
										disabled={pending || action.pending || !choices?.items.length}
										value={selected?.id ?? ""}
										onChange={(e) => pick(e.target.value)}
									>
										<option value="">{t("chooseForward")}</option>
										{choices?.items.map((item) => (
											<option key={item.id} value={item.id}>
												{item.name}
												{choices.items.some((row) => row.id !== item.id && row.name === item.name)
													? ` · :${item.port}`
													: ""}
												{item.online ? "" : ` · ${t("offlineLabel")}`}
											</option>
										))}
									</select>
								</label>
								<IconButton
									aria-label={t("refresh")}
									title={t("refresh")}
									disabled={pending || action.pending}
									hierarchy="tertiary"
									onClick={refresh}
								>
									<RefreshIcon />
								</IconButton>
							</div>
							{warning && <RowNote>{t(warning)}</RowNote>}
							<ErrorLine text={error} />
						</>
					)}
					{current && <RowNote>{t("reuse")}</RowNote>}
					<RowNote>{t("privacy")}</RowNote>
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
						{t(reuse ? "switch" : current ? "replace" : "save")}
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
								pick("");
								setAddress("");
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
