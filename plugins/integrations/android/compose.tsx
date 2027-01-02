import { SendIcon } from "@earendil-works/elanor-icons-react/send";
import { Button, Field, Input, TextArea } from "@earendil-works/elanor-react";
import { ErrorLine, RowNote, useAction } from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import s from "./android.module.css";
import { type Client, useLoad } from "./client.ts";
import { phoneNumber } from "./connection.ts";
import type { Outgoing } from "./contract.ts";
export function Composer({
	held,
	manage,
	initial,
	close,
}: Client & { initial: string; close: (message: string) => void }) {
	const [to, address] = useState(initial);
	const [body, write] = useState("");
	const [sim, choose] = useState<number | null>(null);
	const [review, ask] = useState<Outgoing>();
	const number = phoneNumber(to);
	const action = useAction(held);
	const { data, error, pending } = useLoad(held, (ctx) => manage.sims({}, ctx));
	async function send() {
		if (!review || action.pending) return;
		const result = await action.run((ctx) => manage.sendSms(review, ctx));
		if (result.kind === "done")
			close(
				result.value.requiresConfirmation
					? "Confirm on your phone to send."
					: `SMS to ${review.number} accepted by PlainApp. Delivery is not confirmed.`,
			);
	}
	if (review)
		return (
			<section className={s.composer}>
				<h3>Send SMS to {review.number}?</h3>
				<div className={s.review} dir="auto">
					{review.body}
				</div>
				<RowNote>
					{sim === null ? "Phone default SIM" : data?.find((v) => v.subscriptionId === sim)?.label || `SIM ${sim}`}{" "}
					· Carrier charges may apply. Long texts may be split.
				</RowNote>
				<ErrorLine text={action.error} />
				<div className={s.actions}>
					<Button hierarchy="secondary" disabled={action.pending} onClick={() => ask(undefined)}>
						Edit
					</Button>
					<Button disabled={action.pending} onClick={() => void send()}>
						<SendIcon size={18} />
						{action.pending ? "Submitting…" : "Send SMS"}
					</Button>
				</div>
			</section>
		);
	return (
		<section className={s.composer}>
			<h3>New SMS</h3>
			<Field.Root>
				<Field.Label>To</Field.Label>
				<Input type="tel" value={to} onValueChange={address} placeholder="Phone number" />
			</Field.Root>
			{to && !number && <RowNote>Use one phone number, including the country code if needed.</RowNote>}
			<Field.Root>
				<Field.Label>Message</Field.Label>
				<TextArea rows={5} placeholder="Write a message" value={body} onValueChange={write} maxLength={1600} />
			</Field.Root>
			<RowNote>{body.length} / 1600 characters</RowNote>
			{error && <RowNote>SIM list unavailable. The phone will choose the SIM.</RowNote>}
			{data && data.length > 0 && (
				<div className={s.nav}>
					<Button
						aria-pressed={sim === null}
						hierarchy={sim === null ? "secondary" : "tertiary"}
						onClick={() => choose(null)}
					>
						Phone default
					</Button>
					{data
						.filter((v) => v.subscriptionId >= 0)
						.map((v) => (
							<Button
								aria-pressed={sim === v.subscriptionId}
								hierarchy={sim === v.subscriptionId ? "secondary" : "tertiary"}
								key={v.subscriptionId}
								onClick={() => choose(v.subscriptionId)}
							>
								{v.label || `SIM ${v.subscriptionId}`}
							</Button>
						))}
				</div>
			)}
			<div className={s.actions}>
				<Button hierarchy="secondary" onClick={() => close("")}>
					Cancel
				</Button>
				<Button
					disabled={!number || !body.trim() || pending}
					onClick={() => ask({ number, body, subscriptionId: sim, requestId: crypto.randomUUID() })}
				>
					Review SMS
				</Button>
			</div>
		</section>
	);
}
