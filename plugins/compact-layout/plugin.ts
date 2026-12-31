import { int, plugin } from "@earendil-works/pi-roam/v1";

export const compact = plugin("catherder.compact-layout");
export const maxInset = 16;
export const paneInset = compact.preference<number>("pane-inset", {
	version: 1,
	schema: int({ min: 0, max: maxInset }),
	default: 4,
});
