// Shared verbatim by the srcdoc and the server's CSP hash. Never interpolate sender data here.
export const readerStyle = `
:root {
 color-scheme: light dark;
 --paper: #fff;
 --ink: #29323b;
 --heading: #16202a;
 --secondary: #536271;
 --line: #dbe2e6;
 --soft: #f6f8fa;
 --tint: #eaf4f2;
 --accent: #167569;
 background: var(--paper);
 color: var(--ink);
 font: 14px/1.5 system-ui, -apple-system, "Segoe UI", sans-serif;
 overflow-wrap: anywhere;
}
@media (prefers-color-scheme: dark) {
 :root {
  --paper: #202224;
  --ink: #e1e5e8;
  --heading: #fafbfc;
  --secondary: #b5bfc8;
  --line: #3b4145;
  --soft: #26292c;
  --tint: #263c3b;
  --accent: #80d8ca;
 }
}
body { margin: 0; padding: 10px clamp(9px, 1.65vw, 18px) 16px; }
body > :first-child, td > :first-child, li > :first-child, blockquote > :first-child { margin-top: 0; }
body > :last-child, td > :last-child, li > :last-child, blockquote > :last-child { margin-bottom: 0; }
p, ul, ol, pre, blockquote, .sheet { margin-block: .68em; }
body > :is(p, ul, ol, blockquote) { max-width: 74rem; }
b, strong { font-weight: 650; color: var(--heading); }
h1, h2, h3, h4, h5, h6, .section {
 margin: 1.12em 0 .4em;
 font-size: 1.05em;
 font-weight: 650;
 line-height: 1.35;
 color: var(--heading);
}
h1 { font-size: 1.4em; }
h2 { font-size: 1.22em; }
h3 { font-size: 1.1em; }
ul, ol { padding-inline-start: 1.6em; }
ul ul, ol ol, li > p { margin-block: .2em; }
li + li { margin-top: .16em; }
li::marker { color: var(--accent); }
hr { border: 0; border-top: 1px solid var(--line); margin: 1em 0; }
blockquote { margin-inline: 0; padding-inline-start: .9em; border-inline-start: 3px solid var(--line); color: var(--secondary); }
code, pre { font: .94rem/1.45 ui-monospace, Consolas, monospace; white-space: pre-wrap; }
pre, :not(pre) > code { background: var(--soft); border-radius: 4px; padding: .1em .3em; }
pre { padding: .65em .8em; }
table { border-spacing: 0; max-width: 100%; }
th, td { padding: 0; text-align: start; vertical-align: top; }
.sheet { max-width: 100%; overflow-x: auto; border-radius: 5px; }
.sheet table { width: 100%; border-collapse: collapse; font-size: 13px; line-height: 1.4; font-variant-numeric: tabular-nums; }
.sheet :is(th, td) { padding: 5px 8px; border: 1px solid var(--line); }
.sheet tr:nth-child(even) { background: var(--soft); }
.sheet tbody tr:hover { background: var(--tint); }
.sheet th, .sheet thead, .sheet table:not(:has(thead)) > tbody:first-of-type > tr:first-child {
 background: var(--tint);
 color: var(--heading);
 font-weight: 650;
}
.sheet .short { white-space: nowrap; }
.sheet .prose { min-width: clamp(10em, 23vw, 14em); }
.sheet .number { text-align: end; }
@media (max-width: 700px) {
 .sheet :is(th, td) { padding: 4px 5px; }
 .sheet .short:not(.number) { white-space: normal; overflow-wrap: normal; }
}
`;
