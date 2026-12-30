// What the view does to several files in turn (uploads, moves, copies, the trash), and what it says of it: a small card
// over the corner of the view, which moves nothing under the pointer.

import { Button, IconButton } from "@earendil-works/elanor-react";
import { CloseIcon, ErrorLine, useMessages } from "@earendil-works/pi-roam/v1/web";
import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { Ask } from "./connect.tsx";
import type { Answer } from "./contract.ts";
import css from "./google.module.css";
import { answerTo } from "./listings.ts";
import type { Question } from "./mcp.ts";
import { messages } from "./messages.ts";

export type Said =
	| { readonly kind: "done" }
	| { readonly kind: "ask"; readonly question: Question }
	| { readonly kind: "failed"; readonly text: string };
export type Job = { readonly name: string; readonly run: (answer?: Answer) => Promise<Said> };
type Words = {
	readonly doing: (name: string, at: number, of: number) => string;
	readonly failed: (name: string, why: string) => string;
	/** Said once at least one went well: what, and what may follow. */
	readonly done?: (count: number) => { readonly text: string; readonly next?: ReactNode };
};

/** How long a card with good news stays. */
const STAYS = 8_000;

/** `hint`: what to say under a failure of Google's, such as how to allow more. */
export function useWork(hint: (close: () => void) => ReactNode) {
	const { t } = useMessages(messages);
	const [doing, setDoing] = useState("");
	const [asked, setAsked] = useState<{ readonly question: Question; readonly answer: (choice: string) => void }>();
	const [problems, setProblems] = useState<readonly string[]>([]);
	const [done, setDone] = useState<{ readonly text: string; readonly next?: ReactNode }>();
	const queue = useRef<Promise<unknown>>(Promise.resolve());

	useEffect(() => {
		if (!done) return;
		const timer = setTimeout(() => setDone(undefined), STAYS);
		return () => clearTimeout(timer);
	}, [done]);

	const run = useCallback((jobs: readonly Job[], words: Words) => {
		const work = async () => {
			setProblems([]);
			setDone(undefined);
			let good = 0;
			for (const [at, { name, run }] of jobs.entries()) {
				setDoing(words.doing(name, at + 1, jobs.length));
				let answer: Answer | undefined;
				for (;;) {
					const said = await run(answer).catch(
						(error: unknown): Said => ({
							kind: "failed",
							text: error instanceof Error ? error.message : String(error),
						}),
					);
					if (said.kind === "ask") {
						const { question } = said;
						const choice = await new Promise<string>((resolve) => setAsked({ question, answer: resolve }));
						setAsked(undefined);
						answer = answerTo(question, choice);
						continue;
					}
					if (said.kind === "done") good++;
					else setProblems((before) => [...before, words.failed(name, said.text)]);
					break;
				}
			}
			setDoing("");
			if (good > 0) setDone(words.done?.(good));
		};
		// One thing after the other, also when a second is begun meanwhile.
		queue.current = queue.current.then(work);
	}, []);
	const close = () => {
		setProblems([]);
		setDone(undefined);
	};
	const card = (doing || problems.length > 0 || done) && (
		<div className={css.card}>
			<div>
				{doing && <output>{doing}</output>}
				{asked && <Ask question={asked.question} onAnswer={asked.answer} />}
				{problems.map((text, at) => (
					// biome-ignore lint/suspicious/noArrayIndexKey: they are only ever added to
					<ErrorLine key={at} text={text} />
				))}
				{!doing && problems.length > 0 && hint(close)}
				{done && (
					<output className={css.row}>
						{done.text} {done.next}
					</output>
				)}
			</div>
			{!doing && (
				<IconButton density="compact" aria-label={t("dismiss")} title={t("dismiss")} onClick={close}>
					<CloseIcon />
				</IconButton>
			)}
		</div>
	);
	const say = useCallback((text: string) => setDone({ text }), []);
	return { busy: doing !== "", card, close, run, say };
}
export type Work = ReturnType<typeof useWork>;

/** Under a refusal: Google lets Pi change only its own files until a person allows more. */
export function AllowMore({ onAllow }: { readonly onAllow: (() => void) | undefined }) {
	const { t } = useMessages(messages);
	return (
		<div className={css.allow}>
			<p className={css.note}>{t(onAllow ? "allowNote" : "allowOther")}</p>
			{onAllow && (
				<Button hierarchy="secondary" density="compact" onClick={onAllow}>
					{t("allow")}
				</Button>
			)}
		</div>
	);
}
