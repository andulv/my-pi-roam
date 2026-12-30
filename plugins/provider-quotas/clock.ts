// The page's minute clock: `now` as the minute's start, moving once a minute while the page shows and standing still
// while it is hidden (catching up on return), so a card's elapsed marks and reset lines stay true without a timer per
// row. The timer lives in an effect and goes with its cleanup, never at a module's top.

import { useEffect, useState } from "react";

/** The minute's start in ms, kept current while the page shows. */
export function useMinuteClock(): number {
	const [now, setNow] = useState(() => Date.now());
	useEffect(() => {
		const tick = () => setNow(Date.now());
		const timer = setInterval(tick, 60_000);
		const shown = () => {
			if (document.visibilityState === "visible") tick();
		};
		document.addEventListener("visibilitychange", shown);
		return () => {
			clearInterval(timer);
			document.removeEventListener("visibilitychange", shown);
		};
	}, []);
	return now;
}
