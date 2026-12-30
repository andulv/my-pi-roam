// What a file is, at a glance: Google's own colours for its types.
import { DraftIcon, FolderIcon, ImageIcon } from "@earendil-works/pi-roam/v1/web";
import css from "./google.module.css";

const NATIVE = "application/vnd.google-apps.";
const LINES = "M5 5.5h6M5 8h6M5 10.5h4";
const SHEETS: Readonly<Record<string, readonly [color: string, drawing: string]>> = {
	document: ["#4285f4", LINES],
	spreadsheet: ["#0f9d58", "M4.5 5h7v6h-7zM4.5 8h7M8 5v6"],
	presentation: ["#f4b400", "M4.5 5.5h7v5h-7z"],
	form: ["#7248b9", LINES],
	pdf: ["#ea4335", "M5 11V5h2.5a1.7 1.7 0 0 1 0 3.5H5"],
	word: ["#2b579a", LINES],
	excel: ["#217346", "M5.5 5l5 6M10.5 5l-5 6"],
	powerpoint: ["#d24726", "M4.5 5.5h7v5h-7z"],
};
function typeOf(mimeType: string): string {
	if (mimeType.startsWith(NATIVE)) return mimeType.slice(NATIVE.length);
	if (mimeType === "application/pdf") return "pdf";
	if (/word|opendocument\.text/.test(mimeType)) return "word";
	if (/excel|spreadsheet/.test(mimeType)) return "excel";
	if (/powerpoint|presentation/.test(mimeType)) return "powerpoint";
	return mimeType.split("/")[0] ?? "";
}

export function FileIcon({ mimeType }: { readonly mimeType: string }) {
	const type = typeOf(mimeType);
	const sheet = SHEETS[type];
	const Icon = type === "folder" ? FolderIcon : type === "image" ? ImageIcon : DraftIcon;
	return (
		<span className={css.icon} aria-hidden>
			{sheet ? (
				<svg viewBox="0 0 16 16" role="presentation">
					<rect x="2" y="1.5" width="12" height="13" rx="2" fill={sheet[0]} />
					<path d={sheet[1]} fill="none" stroke="#fff" strokeWidth="1.2" />
				</svg>
			) : (
				<Icon />
			)}
		</span>
	);
}

/** Google Drive's sign, as Google draws it. */
export const DRIVE_SIGN = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 87.3 78"><path fill="#0066da" d="m6.6 66.85 3.85 6.65c.8 1.4 1.95 2.5 3.3 3.3l13.75-23.8H0c0 1.55.4 3.1 1.2 4.5z"/><path fill="#00ac47" d="M43.65 25 29.9 1.2c-1.35.8-2.5 1.9-3.3 3.3L1.2 48.5A9.06 9.06 0 0 0 0 53h27.5z"/><path fill="#ea4335" d="M73.55 76.8c1.35-.8 2.5-1.9 3.3-3.3l1.6-2.75 7.65-13.25c.8-1.4 1.2-2.95 1.2-4.5H59.8l5.85 11.5z"/><path fill="#00832d" d="M43.65 25 57.4 1.2C56.05.4 54.5 0 52.9 0H34.4c-1.6 0-3.15.45-4.5 1.2z"/><path fill="#2684fc" d="M59.8 53H27.5L13.75 76.8c1.35.8 2.9 1.2 4.5 1.2h50.8c1.6 0 3.15-.45 4.5-1.2z"/><path fill="#ffba00" d="m73.4 26.5-12.7-22c-.8-1.4-1.95-2.5-3.3-3.3L43.65 25 59.8 53h27.45c0-1.55-.4-3.1-1.2-4.5z"/></svg>`;
const SIGN = `data:image/svg+xml,${encodeURIComponent(DRIVE_SIGN)}`;
export const DriveIcon = () => (
	<svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true">
		<image href={SIGN} x="2" y="2" width="20" height="20" />
	</svg>
);

export const CopyIcon = () => (
	<svg
		viewBox="0 0 24 24"
		width="24"
		height="24"
		fill="none"
		stroke="currentColor"
		strokeWidth="1.8"
		aria-hidden="true"
	>
		<rect x="8.5" y="8.5" width="11" height="12" rx="1.5" />
		<path d="M15.5 5.5v-2h-11v12h2" />
	</svg>
);
