import type { Context } from "@earendil-works/pi-roam/v1";
import { type ThingViewProps, useAction } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useState } from "react";
import type { Device } from "./contract.ts";

type Held = ThingViewProps<typeof Device, readonly ["connection"]>["held"];
export type Client = { held: Held; manage: NonNullable<Held["can"]["manage"]> };
// Each view is keyed by its request. Keep only this page's result, never phone content in thing state.
export function useLoad<T>(held: Held, read: (ctx: Context) => Promise<T>) {
	const [data, set] = useState<T>();
	const { run, pending, error } = useAction(held);
	const [initial] = useState(() => read);
	useEffect(() => {
		void run(initial).then((r) => {
			if (r.kind === "done") set(r.value);
		});
	}, [initial, run]);
	return { data, pending, error };
}
