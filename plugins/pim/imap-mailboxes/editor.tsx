import { CloseSmallIcon, LinkIcon, RedoIcon, UndoIcon } from "@earendil-works/pi-roam/v1/web";
import { createDocument, Editor, Node } from "@tiptap/core";
import { StarterKit } from "@tiptap/starter-kit";
import { type ReactNode, useLayoutEffect, useRef, useState } from "react";
import c from "./compose.module.css";
import { allowedLink, cleanBody } from "./markup.ts";

const kit = StarterKit.configure({
	trailingNode: false,
	blockquote: { HTMLAttributes: { spellcheck: "false" } },
	link: { openOnClick: false, defaultProtocol: "https", isAllowedUri: allowedLink },
});
// Preserve table structure when importing a formatted message without adding
// spreadsheet commands or trusting arbitrary sender attributes.
const tableNodes = [
	["table", "row+"],
	["tr", "(td | th)+"],
	["td", "block+"],
	["th", "block+"],
].map(([tag, content]) =>
	Node.create({
		name: tag === "tr" ? "row" : tag,
		group: tag === "table" ? "block" : undefined,
		content,
		parseHTML: () => [{ tag }],
		renderHTML: () => (tag === "table" ? [tag, ["tbody", 0]] : [tag, 0]),
	}),
);
function ListIcon({ numbered = false }: { numbered?: boolean }) {
	return (
		<svg
			viewBox="0 0 20 20"
			aria-hidden="true"
			fill="none"
			stroke="currentColor"
			strokeWidth="1.6"
			strokeLinecap="round"
		>
			<path d="M8 5h10M8 10h10M8 15h10" />
			{numbered ? (
				<path strokeWidth="1.25" d="M2 4l1.6-1v5m-2 4c1-2 4-1 3 1l-3 3h3" />
			) : (
				<path strokeWidth="2.8" d="M3 5h.01 M3 10h.01 M3 15h.01" />
			)}
		</svg>
	);
}
const buttons = [
	["Bold", "bold", <b key="b">B</b>, (e: Editor) => e.chain().focus().toggleBold().run(), "B"],
	["Italic", "italic", <i key="i">I</i>, (e: Editor) => e.chain().focus().toggleItalic().run(), "I"],
	["Underline", "underline", <u key="u">U</u>, (e: Editor) => e.chain().focus().toggleUnderline().run(), "U"],
	[
		"Bulleted list",
		"bulletList",
		<ListIcon key="bullets" />,
		(e: Editor) => e.chain().focus().toggleBulletList().run(),
		"Shift+8",
	],
	[
		"Numbered list",
		"orderedList",
		<ListIcon key="numbers" numbered />,
		(e: Editor) => e.chain().focus().toggleOrderedList().run(),
		"Shift+7",
	],
	["Block quote", "blockquote", "❝", (e: Editor) => e.chain().focus().toggleBlockquote().run(), "Shift+B"],
] as const;

// Keep the note and its undo history intact. The caller stores the combined
// document and clears the locked original in a single draft update.
function appendQuote(editor: Editor, html: string) {
	const end = editor.state.doc.content.size;
	const quote = createDocument(html, editor.schema);
	editor
		.chain()
		.insertContentAt(end, quote.content)
		.setMeta("addToHistory", false)
		.setMeta("preventUpdate", true)
		.focus(end + 1)
		.run();
	return editor.getHTML();
}

// Tiptap owns just the editable surface. Re-rendering the header never replaces
// the document, selection or undo history under the person's cursor.
export function RichText({
	initial,
	focus,
	onChange,
	children,
}: {
	initial: string;
	focus: boolean;
	onChange: (html: string) => void;
	children?: (append: (html: string) => string) => ReactNode;
}) {
	const mount = useRef<HTMLDivElement>(null);
	const start = useRef({ initial, focus });
	const changed = useRef(onChange);
	useLayoutEffect(() => {
		changed.current = onChange;
	});
	const [editor, setEditor] = useState<Editor>();
	const [marks, active] = useState<string[]>([]);
	const [href, link] = useState<string>();
	const url = useRef<HTMLInputElement>(null);
	useLayoutEffect(() => {
		const instance = new Editor({
			element: mount.current!,
			extensions: [kit, ...tableNodes],
			content: start.current.initial,
			injectCSS: false,
			editorProps: {
				attributes: { role: "textbox", "aria-label": "Message body", "aria-multiline": "true", spellcheck: "true" },
				transformPastedHTML: (html) => cleanBody(html, "paste").innerHTML,
				handleKeyDown: (_view, event) => {
					if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
						link(instance.getAttributes("link").href || "");
						return true;
					}
					return false;
				},
			},
			onUpdate: ({ editor }) => changed.current(editor.getHTML()),
			onTransaction: ({ editor }) => {
				const names = [...buttons.map(([, name]) => name), "link"].filter((name) => editor.isActive(name));
				active((old) => (old.join() === names.join() ? old : names));
			},
		});
		setEditor(instance);
		if (start.current.focus) instance.view.dom.focus();
		return () => instance.destroy();
	}, []);
	const editing = href !== undefined;
	useLayoutEffect(() => {
		if (editing) url.current?.select();
	}, [editing]);
	function close() {
		link(undefined);
		editor?.commands.focus();
	}
	function apply(value: string) {
		if (!editor) return;
		const chain = editor.chain().focus().extendMarkRange("link");
		if (!value) chain.unsetLink().run();
		else if (editor.state.selection.empty && !editor.isActive("link"))
			chain.insertContent({ type: "text", text: value, marks: [{ type: "link", attrs: { href: value } }] }).run();
		else chain.setLink({ href: value }).run();
		link(undefined);
	}
	return (
		<>
			{editor && (
				<fieldset aria-label="Formatting" className={c.tools}>
					{buttons.map(([label, name, icon, run, key]) => (
						<button
							key={name}
							type="button"
							title={`${label} · Ctrl/⌘+${key}`}
							aria-label={label}
							aria-pressed={marks.includes(name)}
							onClick={() => run(editor)}
						>
							{icon}
						</button>
					))}
					<button
						type="button"
						aria-label="Link"
						title="Link · Ctrl/⌘+K"
						aria-pressed={marks.includes("link")}
						onClick={() => link(editor.getAttributes("link").href || "")}
					>
						<LinkIcon />
					</button>
					<button
						type="button"
						title="Undo · Ctrl/⌘+Z"
						aria-label="Undo"
						onClick={() => editor.chain().focus().undo().run()}
					>
						<UndoIcon />
					</button>
					<button
						type="button"
						title="Redo · Ctrl/⌘+Shift+Z"
						aria-label="Redo"
						onClick={() => editor.chain().focus().redo().run()}
					>
						<RedoIcon />
					</button>
				</fieldset>
			)}
			{href !== undefined && (
				<form
					className={c.link}
					onSubmit={(e) => {
						e.preventDefault();
						if (allowedLink(href.trim())) apply(href.trim());
					}}
				>
					<input
						ref={url}
						placeholder="https://… or mailto:…"
						aria-label="Link address"
						value={href}
						onChange={(e) => link(e.target.value)}
						onKeyDown={(e) => {
							if (e.key === "Escape") {
								e.stopPropagation();
								close();
							}
						}}
					/>
					<button type="submit" disabled={!allowedLink(href.trim())}>
						Apply
					</button>
					{marks.includes("link") && (
						<button type="button" onClick={() => apply("")}>
							Remove
						</button>
					)}
					<button type="button" aria-label="Cancel link" onClick={close}>
						<CloseSmallIcon />
					</button>
				</form>
			)}
			<div ref={mount} className={c.editor} />
			{editor && children?.((html) => appendQuote(editor, html))}
		</>
	);
}
