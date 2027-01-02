import { useEffect, useRef, useState } from "react";
import s from "./cloud.module.css";
import type { ExtraRequest } from "./contract.ts";
import { bytes, type Item } from "./library.tsx";

const services = {
	notes: "Notes",
	reminders: "Reminders",
	calendar: "Calendar",
	invites: "Apple Invites",
	trash: "Recently Deleted · Drive",
	storage: "Storage",
	devices: "Devices & Find My",
	family: "Family Sharing",
	aliases: "Hide My Email",
} as const;
type Entry = { file?: string; name: string; detail?: string; size?: number; body?: string; request?: ExtraRequest };
type Answer = {
	month?: string;
	entries?: Entry[];
	used?: number;
	capacity?: number;
	error?: string;
	state?: string;
	notice?: string;
};
export type Extra = (q: ExtraRequest) => Promise<Answer>;
type Step = { name: string; request: ExtraRequest; result?: Answer };
export function Services({ ask, download }: { ask: Extra; download: (items: Item[]) => Promise<void> }) {
	const [stack, set] = useState<Step[]>([]);
	const current = stack.at(-1);
	const dialog = useRef<HTMLDialogElement>(null);
	const stamp = useRef(0);
	function back(depth: number) {
		stamp.current++;
		set(stack.slice(0, depth));
		if (!depth) dialog.current?.close();
	}
	async function go(step: Step, refresh = false) {
		const id = ++stamp.current;
		const previous = refresh ? stack.slice(0, -1) : stack;
		set([...previous, { name: step.name, request: step.request }]);
		if (!dialog.current?.open) dialog.current?.showModal();
		dialog.current?.scrollTo(0, 0);
		const result = await ask({ ...step.request, refresh }).catch(() => ({ error: "Request failed. Try again." }));
		if (id === stamp.current) set([...previous, { ...step, result }]);
	}
	useEffect(() => {
		const el = dialog.current;
		return () => el?.close();
	}, []);
	const result = current?.result;
	return (
		<>
			<select
				className={s.moreServices}
				aria-label="More iCloud services"
				value=""
				onChange={(e) => {
					const op = e.target.value as keyof typeof services;
					void go({ name: services[op], request: { op } });
				}}
			>
				<option disabled value="">
					More
				</option>
				{Object.entries(services).map(([id, label]) => (
					<option key={id} value={id}>
						{label}
					</option>
				))}
			</select>
			<dialog aria-label={current?.name} ref={dialog} className={s.service} onCancel={() => back(0)}>
				<header>
					{stack.length > 1 && (
						<button type="button" onClick={() => back(stack.length - 1)}>
							‹ Back
						</button>
					)}
					<strong>{current?.name}</strong>
					<span className={s.space} />
					{current && result && !["family", "devices"].includes(current.request.op) && (
						<button type="button" onClick={() => void go(current, true)}>
							Refresh
						</button>
					)}
					<button type="button" onClick={() => back(0)}>
						Close
					</button>
				</header>
				<section key={stamp.current}>
					{!result ? (
						<output>Loading from iCloud…</output>
					) : result.error || result.state ? (
						<p role="alert">{result.error || "Reconnect to iCloud to continue."}</p>
					) : (
						<>
							{result.capacity != null && result.used != null && (
								<>
									<h2>
										{bytes(result.used)} of {bytes(result.capacity)} used
									</h2>
									<progress max={result.capacity || 1} value={result.used} />
									<p>{bytes(Math.max(0, result.capacity - result.used))} available</p>
								</>
							)}
							{result.month && (
								<input
									aria-label="Calendar month"
									type="month"
									value={result.month}
									onChange={(e) => {
										if (e.target.value)
											void go({ name: "Calendar", request: { op: "calendar", key: e.target.value } }, true);
									}}
								/>
							)}
							{result.notice && <p>{result.notice}</p>}
							{result.entries?.map(({ name, detail, size, body, request, file }, index) => {
								const content = (
									<>
										<span>
											{name}
											{detail && <small>{detail}</small>}
										</span>
										{size != null && <b>{bytes(size)}</b>}
										{request && "›"}
									</>
								);
								const key = request?.key || `${name}-${index}`;
								return request ? (
									<button key={key} type="button" onClick={() => void go({ name, request })}>
										{content}
									</button>
								) : (
									<article key={key}>
										{content}
										{body && <pre>{body}</pre>}
										{file && (
											<button type="button" onClick={() => void download([{ name, key: file }])}>
												Download attachment
											</button>
										)}
									</article>
								);
							})}
							{!result.entries?.length && !result.notice && <p>No items returned.</p>}
						</>
					)}
				</section>
			</dialog>
		</>
	);
}
