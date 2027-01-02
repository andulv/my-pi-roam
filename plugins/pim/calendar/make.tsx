import type { InputOf } from "@earendil-works/pi-roam/v1";
import {
	CheckIcon,
	ChoiceRow,
	type MakeProps,
	RowHeading,
	RowList,
	RowNote,
	useMakeState,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import type { Calendar } from "./contract.ts";
import { messages } from "./messages.ts";

type Input = InputOf<typeof Calendar>;
export function Make({ onState, blocked, prefill }: MakeProps<Input>) {
	const { t } = useMessages(messages);
	const [provider, pick] = useState<NonNullable<Input["provider"]>>(prefill?.provider ?? "local");
	useMakeState(onState, () => ({ kind: "ready", input: { provider } }), [provider]);
	const choices = [
		["local", "local", "localHint"],
		["google", "googleName", "googleHint"],
		["outlook", "microsoftName", "microsoftHint"],
	] as const;
	return (
		<>
			<RowHeading>{t("type")}</RowHeading>
			<RowList>
				{choices.map(([value, label, hint]) => (
					<ChoiceRow
						key={value}
						data={{ "data-account-type": value }}
						Icon={undefined}
						name={t(label)}
						description={t(hint)}
						current={provider === value}
						end={provider === value ? <CheckIcon /> : undefined}
						disabled={blocked}
						onChoose={() => pick(value)}
					/>
				))}
			</RowList>
			{provider !== "local" && <RowNote>{t("next")}</RowNote>}
		</>
	);
}
