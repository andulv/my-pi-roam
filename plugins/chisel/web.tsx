import { Button, Field, Input, Stack, Text } from "@earendil-works/elanor-react";
import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import {
	ConfirmSheet,
	ErrorLine,
	PlugConnectIcon,
	RowNote,
	type ThingViewProps,
	thingPage,
	useAction,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import { messages, Tunnel, view } from "./contract.ts";
import css from "./page.module.css";

const read = ["status"] as const;
type Props = ThingViewProps<typeof Tunnel, typeof read>;
function Page({ thing, held }: Props) {
	return (
		<div className={css.page}>
			<Client key={thing} held={held} />
		</div>
	);
}

function Client({ held }: Pick<Props, "held">) {
	const { t } = useMessages(messages);
	const [input, set] = useState("");
	const [confirm, ask] = useState(false);
	const action = useAction(held);
	const manage = held.can.manage;
	const status = held.data.status;
	const connect = async () => {
		if (!manage || action.pending) return;
		const code = input.trim();
		set("");
		await action.run((ctx) => manage.connect({ code }, ctx));
	};
	return (
		<Stack align="stretch" gap="medium">
			<Text>{t("route")}</Text>
			{status === "missing" ||
			status === "denied" ||
			status === "failed" ||
			status === "locked" ||
			status === "busy" ? (
				<ErrorLine text={t(status)} />
			) : (
				<output>
					<Text>{t(status)}</Text>
				</output>
			)}
			{manage &&
				status !== "busy" &&
				(status === "idle" ? (
					<>
						<RowNote>{t("setup")}</RowNote>
						<Field.Root>
							<Field.Label>{t("code")}</Field.Label>
							<Input
								type="password"
								autoComplete="new-password"
								value={input}
								onValueChange={set}
								disabled={action.pending}
							/>
						</Field.Root>
						<Button disabled={!input.trim() || action.pending} onClick={() => void connect()}>
							{t("connect")}
						</Button>
					</>
				) : (
					<>
						<RowNote>{t("notice")}</RowNote>
						<Button hierarchy="secondary" disabled={action.pending} onClick={() => ask(true)}>
							{t("forget")}
						</Button>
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
				))}
			<ErrorLine text={action.error} />
		</Stack>
	);
}
export default defineFacet((_, self) => {
	self.contribute(Translations, messages.translations);
	thingPage(self, Tunnel, {
		icon: PlugConnectIcon,
		title: messages.message("title"),
		face: { share: false },
		views: [{ id: view, title: messages.message("title"), area: "main", component: Page, read }],
	});
});
