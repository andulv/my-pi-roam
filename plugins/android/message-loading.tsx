import { useEffect, useState } from "react";
import m from "./messages.module.css";

export function Loading({ label }: { label: string }) {
	const [seconds, elapsed] = useState(0);
	useEffect(() => {
		const start = performance.now();
		const timer = setInterval(() => elapsed(Math.round((performance.now() - start) / 1000)), 1000);
		return () => clearInterval(timer);
	}, []);
	return (
		<div className={m.loading}>
			<progress aria-label={label} />
			<span>
				{label}…{seconds > 0 && <span aria-hidden="true"> {seconds} s</span>}
			</span>
		</div>
	);
}
