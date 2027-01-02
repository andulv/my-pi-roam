import type { InputOf } from "@earendil-works/pi-roam/v1";
import {
	CheckIcon,
	ChoiceRow,
	type MakeProps,
	type MakeState,
	RowHeading,
	RowList,
	useAction,
	useHeld,
	useMakeState,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import s from "./contacts.module.css";
import { type AccountStatus, type Book, BookDraft, draftThing } from "./contract.ts";
import { DavForm } from "./dav-form.tsx";
import { messages } from "./messages.ts";
import { CloudSignIn } from "./settings.tsx";

type Input = InputOf<typeof Book>;
type Provider = AccountStatus["provider"];

const choices = [
	["local", "local", "localHint"],
	["google", "googleName", "googleHint"],
	["outlook", "microsoftName", "microsoftHint"],
	["carddav", "carddavName", "carddavHint"],
] as const;

export function Make({ workspace, onState, blocked, prefill }: MakeProps<Input>) {
	const { t } = useMessages(messages);
	// A prefill can suggest a source, never a sign-in or a tested connection.
	const initial = prefill?.provider;
	const [provider, pick] = useState<Provider>(initial === "domeneshop" ? "carddav" : (initial ?? "local"));
	const [input, stage] = useState<Input>();
	const drafting = useHeld(BookDraft, provider === "local" ? undefined : { workspace }, []);
	const draft = drafting.kind === "ready" ? drafting.held.plain : undefined;
	const { run, pending } = useAction(draft);
	useMakeState(onState, (): MakeState<Input> => {
		if (provider === "local") return { kind: "ready", input: { provider } };
		if (drafting.kind === "failed") return { kind: "missing", line: drafting.error };
		if (drafting.kind === "unavailable") return { kind: "missing", line: drafting.why ?? t("unavailable") };
		if (drafting.kind === "loading" || pending) return { kind: "waiting" };
		if (input?.provider === provider) return { kind: "ready", input };
		return { kind: "missing", line: t(provider === "carddav" ? "testFirst" : "signInFirst") };
	}, [provider, input, drafting, pending, t]);
	return (
		<>
			<RowHeading>{t("source")}</RowHeading>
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
						disabled={blocked || pending}
						onChoose={() => {
							if (provider === value) return;
							stage(undefined);
							pick(value);
						}}
					/>
				))}
			</RowList>
			{provider !== "local" && (
				<div className={`${s.shell} ${s.inline}`}>
					<fieldset className={s.make} disabled={blocked || pending}>
						<small>{t("sharing")}</small>
						{draft &&
							(provider === "carddav" ? (
								<DavForm
									draft={draft}
									run={run}
									blocked={blocked}
									testing={pending}
									picked={(choice) => stage(choice && { provider, ...choice })}
								/>
							) : (
								<CloudSignIn
									key={provider}
									auth={draft}
									thing={draftThing(workspace)}
									provider={provider}
									finish={(attempt) => stage({ provider, attempt })}
									clear={() => stage(undefined)}
								/>
							))}
					</fieldset>
				</div>
			)}
		</>
	);
}
