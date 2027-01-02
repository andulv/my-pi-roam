import { Button } from "@earendil-works/elanor-react";
import type { RequestFormProps } from "@earendil-works/pi-roam/v1/web";
import { useMemo, useState } from "react";
import { defaults, message, type Reply, valid } from "./answers.ts";
import { Panel, Picture } from "./displays.tsx";
import { Control } from "./fields.tsx";
import type { FormSpec } from "./library.ts";
import s from "./openui.module.css";
import { actions, compile, isField, isForm, type Program, stepsOf } from "./program.ts";

type QuestionProps = RequestFormProps<{ ui: string; title: string }, Reply>;
type Props = { ui: string; request?: QuestionProps; stage?: (text: string) => boolean };

export function QuestionCard(props: QuestionProps) {
	if (!props.canAnswer && !props.refreshing && !props.pending) {
		if (!props.mine) return null;
		return (
			<details className={s.details}>
				<summary>{props.mine.cancelled ? "Cancelled" : "Your answers"}</summary>
				<pre className={s.passage}>{message(props.mine)}</pre>
			</details>
		);
	}
	return <Card ui={props.input.ui} request={props} />;
}
export function Card(props: Props) {
	const { ui, request } = props;
	const ask = !!request;
	const program = useMemo(() => {
		try {
			return compile(ui, ask);
		} catch {
			return null;
		}
	}, [ui, ask]);
	if (!program)
		return (
			<details open>
				<summary>Unable to show OpenUI</summary>
				<pre className={s.passage}>{ui}</pre>
				{request?.canAnswer && (
					<Button type="button" onClick={() => void request.decline()}>
						Decline
					</Button>
				)}
			</details>
		);
	return <Contents {...props} key={ui} program={program} />;
}
function Contents({ program, request, stage }: Props & { program: Program }) {
	const [local, setLocal] = useState<Reply>(() => ({ cancelled: false, values: defaults(program.fields) }));
	const [notice, setNotice] = useState("");
	const [fallback, setFallback] = useState("");
	function draft(text: string) {
		const inserted = stage?.(text);
		setNotice(inserted ? "Added to your draft. Review before sending." : "Copy into your message to continue:");
		setFallback(inserted ? "" : text);
	}
	const reply = request?.draft ?? local;
	return (
		<div className={request ? s.embedded : s.card} data-openui="">
			<div className={s.stack} data-layout={program.direction} data-gap={program.gap}>
				{program.items.map((item, i) =>
					isForm(item) ? (
						<Collect
							key="form"
							form={item}
							reply={reply}
							change={request?.setDraft ?? setLocal}
							request={request}
							send={(answer) => (request ? void request.answer(answer) : draft(message(answer)))}
						/>
					) : (
						<Panel key={`${item.kind}-${i}`} item={item} draft={draft} />
					),
				)}
			</div>
			{notice && <output className={s.note}>{notice}</output>}
			{fallback && (
				<textarea
					aria-label="Message to copy"
					className={s.box}
					value={fallback}
					readOnly
					onFocus={(e) => e.target.select()}
				/>
			)}
		</div>
	);
}
function Collect({
	form,
	reply,
	change,
	send,
	request,
}: {
	form: FormSpec;
	reply: Reply;
	change: (next: Reply) => void;
	send: (answer: Reply) => void;
	request?: QuestionProps;
}) {
	const [page, setPage] = useState(0);
	const [showErrors, setShowErrors] = useState(false);
	const steps = stepsOf(form);
	const step = steps[page];
	const final = page === steps.length - 1;
	const { values, comment } = reply;
	const disabled = !!request && (request.pending || request.refreshing || !request.canAnswer);
	function advance(action?: string) {
		if (disabled) return;
		const problem = steps.findIndex(
			(part, i) => i <= page && part.fields.some((f) => isField(f) && !valid(f, values[f.name])),
		);
		if (problem >= 0) {
			setShowErrors(true);
			setPage(problem);
			return;
		}
		setShowErrors(false);
		if (final && action) send({ ...reply, action });
		else setPage(page + 1);
	}
	const hideFirst = !!request && form.kind === "Questions" && !form.title;
	return (
		<fieldset className={s.group} disabled={disabled}>
			<div className={s.form}>
				{!request && form.title && <strong className={s.heading}>{form.title}</strong>}
				{steps.length > 1 && (
					<div className={s.wizard} aria-live="polite">
						<div className={s.progress}>
							{steps.map((part, i) => (
								// biome-ignore lint/suspicious/noArrayIndexKey: fixed steps
								<span key={i} title={part.title} data-complete={i <= page} />
							))}
						</div>
						<div className={s.row}>
							<strong>{step.title}</strong>
							<span className={s.hint}>
								Step {page + 1} of {steps.length}
							</span>
						</div>
					</div>
				)}
				{step.fields.map((item, i) =>
					isField(item) ? (
						<Control
							field={item}
							key={item.name}
							hideLabel={hideFirst && i === 0}
							value={values[item.name]}
							invalid={showErrors && !valid(item, values[item.name])}
							change={(value) => change({ ...reply, values: { ...values, [item.name]: value } })}
						/>
					) : (
						// biome-ignore lint/suspicious/noArrayIndexKey: immutable step content
						<Picture key={i} item={item} />
					),
				)}
				{request && (
					<textarea
						rows={1}
						aria-label="Optional comment"
						placeholder="Add a comment (optional)"
						className={s.box}
						maxLength={2000}
						value={comment ?? ""}
						onChange={(event) => change({ ...reply, comment: event.currentTarget.value })}
					/>
				)}
				{request?.failed && (
					<span className={s.error} role="alert">
						Couldn’t send. Check the answers and try again.
					</span>
				)}
				{!request && final && <span className={s.hint}>Adds your answers to the composer for review.</span>}
				<div className={s.actions}>
					{request && (
						<Button
							type="button"
							hierarchy="tertiary"
							onClick={() => send({ cancelled: true, values: {}, ...(comment ? { comment } : {}) })}
						>
							Cancel
						</Button>
					)}
					<span className={s.spacer} />
					{page > 0 && (
						<Button
							type="button"
							hierarchy="secondary"
							onClick={() => {
								setPage(page - 1);
								setShowErrors(false);
							}}
						>
							Back
						</Button>
					)}
					{final ? (
						actions(form).map((label, i) => (
							<Button
								key={label}
								type="button"
								hierarchy={i === 0 ? "primary" : "secondary"}
								onClick={() => advance(label)}
							>
								{label}
							</Button>
						))
					) : (
						<Button type="button" onClick={() => advance()}>
							Next
						</Button>
					)}
				</div>
			</div>
		</fieldset>
	);
}
