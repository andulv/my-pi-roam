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
