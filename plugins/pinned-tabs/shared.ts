// What parts drawn apart on the page need of each other: a session's own part tells the commands of its tab in use,
// the pinned panes tell the sidebar's row menus what a row pins. Each is there while the part it comes from is mounted.
import type { RailRow } from "@earendil-works/pi-roam/v1/web/coding";

export type Toggle = { readonly pinned: boolean; readonly toggle: () => void };

class Told<T> {
	#value: T | undefined;
	readonly #listeners = new Set<() => void>();
	readonly read = (): T | undefined => this.#value;
	readonly subscribe = (changed: () => void) => {
		this.#listeners.add(changed);
		return () => void this.#listeners.delete(changed);
	};
	/** Tells `value` until the answered call, or until another is told. */
	readonly tell = (value: T): (() => void) => {
		this.#set(value);
		return () => {
			if (this.#value === value) this.#set(undefined);
		};
	};
	#set(value: T | undefined): void {
		this.#value = value;
		for (const changed of this.#listeners) changed();
	}
}

/** The tab in use of the session in the main area. */
export const shownTab = new Told<Toggle>();

/** The pin a sidebar row stands for; `undefined` for a row nothing can be pinned of. */
export const rowPins = new Told<(row: RailRow) => Toggle | undefined>();
