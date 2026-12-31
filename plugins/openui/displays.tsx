import { Button } from "@earendil-works/elanor-react";
import { useState } from "react";
import type { Display, Visual } from "./library.ts";
import s from "./openui.module.css";

export function Picture({ item }: { item: Visual }) {
	switch (item.kind) {
		case "TextContent":
			return (
				<p className={s.text} data-size={item.size}>
					{item.text}
				</p>
			);
		case "TextCallout":
			return (
				<div className={s.callout} data-tone={item.tone}>
					<strong>{item.title}</strong>
					{item.body && <p className={s.text}>{item.body}</p>}
				</div>
			);
		case "Metric":
			return (
				<div className={s.metric}>
					<span className={s.hint}>{item.label}</span>
					<strong>{item.value}</strong>
					{item.note && <span className={s.hint}>{item.note}</span>}
				</div>
			);
		case "ScrollingTextView":
			return (
				<div>
					<strong>{item.title}</strong>
					<pre className={s.passage}>{item.text}</pre>
				</div>
			);
		case "BarChart": {
			const max = Math.max(...item.values) || 1;
			return (
				<div className={s.chart}>
					<strong>{item.title}</strong>
					{item.labels.map((label, i) => (
						<div className={s.bar} key={label}>
							<span>{label}</span>
							<span className={s.track}>
								<span style={{ width: `${(item.values[i] / max) * 100}%` }} />
							</span>
							<span>
								{item.values[i]}
								{item.unit}
							</span>
						</div>
					))}
				</div>
			);
		}
		case "Table":
			return (
				<div className={s.table}>
					<table>
						<thead>
							<tr>
								{item.columns.map((c) => (
									<th key={c.heading} scope="col" data-format={c.format}>
										{c.heading}
									</th>
								))}
							</tr>
						</thead>
						<tbody>
							{item.columns[0].values.map((_, i) => (
								// biome-ignore lint/suspicious/noArrayIndexKey: immutable rows, shared values allowed
								<tr key={i}>
									{item.columns.map((c) => (
										<td key={c.heading} data-format={c.format}>
											{c.values[i]}
										</td>
									))}
								</tr>
							))}
						</tbody>
					</table>
				</div>
			);
	}
}
function Content({ items }: { items: Visual[] }) {
	return (
		<div className={s.stack}>
			{items.map((item, i) => (
				// biome-ignore lint/suspicious/noArrayIndexKey: immutable OpenUI syntax tree
				<Picture key={i} item={item} />
			))}
		</div>
	);
}
export function Panel({ item, draft }: { item: Display; draft?: (text: string) => void }) {
	const [active, setActive] = useState(0);
	switch (item.kind) {
		case "DraftPrompt":
			return (
				<div>
					<Button
						hierarchy="secondary"
						type="button"
						onClick={() => draft?.(item.prompt)}
						title={`Draft: ${item.prompt}`}
					>
						{item.label}
					</Button>
				</div>
			);
		case "Accordion":
			return (
				<div>
					{item.items.map((part) => (
						<details className={s.details} key={part.id}>
							<summary>{part.title}</summary>
							<Content items={part.content} />
						</details>
					))}
				</div>
			);
		case "Tabs":
			return (
				<div className={s.stack}>
					<div className={s.tabs}>
						{item.items.map((tab, i) => (
							<button key={tab.id} type="button" aria-pressed={i === active} onClick={() => setActive(i)}>
								{tab.title}
							</button>
						))}
					</div>
					<Content items={item.items[active].content} />
				</div>
			);
		default:
			return <Picture item={item} />;
	}
}
