# OpenUI

Inline OpenUI Lang cards for Pi Roam. **Give the person controls that match the decision.** A few alternatives make good radio buttons. A rollout percentage, start date and notification preference make a bad list of radio buttons.

## When to use it

Both direct tools take `{ ui: string }`. Pass the program itself, **not** a Markdown fence, HTML or a file. These are examples, not live data.

- **`ask_user_question`** when you need a decision before continuing. One call groups related inputs and waits. A person answers in the transcript or Inbox. Use one `Form`, `Wizard` or `Questions`, alone or with context in a `Stack`. Do not add a comment field or Cancel button. The tool returns the chosen action and `name: value` lines, then an optional `comment:`. On cancellation, decline, expiry or closure, don't assume consent.
- **`show_openui`** for a comparison, grouped findings, optional questionnaire or drill-down, even if the person never mentions UI. It displays the card in chat and returns immediately. `DraftPrompt` and form actions put their text in the matching composer for review (or show text to copy). They **never send**, and you don't get a user's answers unless they send the message. Follow with the takeaway, not a duplicate report.
- Use Markdown for a straightforward answer. Use Roam's own access and sign-in requests for permissions and credentials; don't collect secrets. Use `pi__things__workspace__ask` for a nonblocking request to particular recipients, and a separate widget for bespoke logic or a persistent application.

## Examples

**Mixed controls** — put tradeoffs beside the decision, not in a separate message. `submitLabel` may also be an array of outcome labels (up to four). These only tell the agent what was chosen.

```openui
root = Stack([cost, scope])
cost = Table([Col("Tier", ["Basic", "Team"]), Col("Monthly fee", [9, 19], "number")])
scope = Form("Trial settings", [tier, seats, renew, start], ["Use settings", "Revise proposal"])
tier = Select("tier", "Tier", ["Basic", "Team"], "Team")
seats = Slider("seats", "Seats", 1, 20, 5)
renew = Switch("renew", "Auto-renew", false)
start = DatePicker("start", "Start date", null, true)
```

**Wizard** — use distinct stages when one form would be long. The host handles Back, Next, per-step validation and state; only the last step can submit.

```openui
root = Wizard("Team setup", [about, setup, prefs], "Send survey")
about = Step("About you", [Input("name", "Name", "Ada", true), Select("role", "Role", ["Developer", "Designer"], "Developer")])
setup = Step("Work setup", [Slider("size", "Team size", 1, 20, 6), Switch("remote", "Remote", true)])
prefs = Step("Preferences", [Chips("stack", "Stack", ["React", "Node", "Swift"], ["React", "Node"]), Checkboxes("habits", "Habits", ["Pairing", "Reviews"], ["Reviews"]), TextArea("hours", "Working hours", "9–5")])
```

**Simple decisions** — Livecraft's `Questions` shorthand. Every question is required. Options are strings or `QuestionOption(value, label, description?, recommended?)`. A recommendation preselects; `multiSelect` permits several, `allowText` adds Other. You can mix a `Question` with other controls inside a `Form` or `Step` too.

```openui
root = Questions([scope, checks], "Refactor setup", "Start")
scope = Question("areas", "Which areas?", [QuestionOption("ui", "Interface", "Update the cards", true), "API"], true)
checks = Question("checks", "Run which tests?", ["Focused", "Full"], false, true)
```

**Optional exploration** — `show_openui` with local details and an editable follow-up. A card doesn't fetch data.

```openui
root = Stack([time, details, follow])
time = BarChart("Response time", ["Before", "After"], [94, 38], " ms")
details = Accordion([AccordionItem("cache", "What changed?", [TextContent("Removed a second lookup.")])])
follow = DraftPrompt("See traces", "Show me both traces and explain the slowest span.")
```

## Local catalog

One named assignment per line; start with `root = ...`. Use quoted strings, numbers, booleans, arrays and references (forward references work). Arguments are positional; `?` marks an optional slot, `null` skips one. Field names are unique IDs starting with a letter; `comment` is reserved. Controls take their defaults directly. No `$state`, code, remote resources, `@` calls or arbitrary actions.

- `Stack(items, direction?, gap?)`: top-level displays and at most one form. Direction `column` or `row` (wraps); gap `s`, `m`, `l`.
- `Questions(questions, title?, submitLabel?)`, `Question(name, question, options, multiSelect?, allowText?)`, `Form(title, fields, submitLabel?)`, `Wizard(title, steps, submitLabel?)`, `Step(title, fields)`. Each form or step needs at least one control. You can interleave basic displays with controls.
- `Input(name, label, initial?, required?, placeholder?)`, `TextArea` with the same arguments, `DatePicker(name, label, initial?, required?)` (YYYY-MM-DD), `Switch(name, label, initial?)` (boolean), `Slider(name, label, min, max, initial, step?, unit?)` (step defaults to 1, must divide the range).
- `Select(name, label, options, initial?, required?)`, `Checkboxes(name, label, options, selected?, required?)`, `Chips` with the same arguments as `Checkboxes`. Use arrays of strings for options and multi-selection defaults. Multi-select answers are JSON arrays.
- Basic displays: `TextContent(text, size?)` (`small`, `medium`, `large`), `TextCallout(tone, title, body?)` (`info`, `success`, `warning`, `danger`), `ScrollingTextView(title, text)`, `Metric(label, value, note?)`, `BarChart(title, labels, values, unit?)` (nonnegative), `Table(columns)` with `Col(heading, values, format?)` (`text`, `number`).
- `Accordion(items)` and `Tabs(items)` take `AccordionItem(id, title, content)` or `TabItem(id, title, content)` respectively. Content is an array of basic displays. `DraftPrompt(label, prompt)` is for `show_openui` only.

## Installation and permissions

From this directory with Pi Roam 1.12 and Node 26.15.1 or later:

```sh
npm ci --omit=dev --ignore-scripts
pi-roam plugin install "$PWD"
```

Both tools start enabled. Use **Settings → Agent tools → OpenUI** to override them per place. The tools are offered directly to main agents, not subagents or Code Mode scripts. The prompt explains when to use each available tool and points to this document for syntax and examples. No API key or other service is needed.

A blocking question is a native, session-scoped request. The first eligible participant to respond settles it; a submitted answer or cancellation comment is visible in tool output to transcript readers. Unsubmitted edits are local to the mounted card, not synchronized drafts. Stop withdraws a parked request. Restarting Pi preserves a parked call. Programs are limited to 16,000 characters, 40 controls and 10 steps; invalid programs return feedback before anyone is asked. Both controls and server check answers.

## Port notes and testing

Based on [Pi Livecraft's OpenUI integration](https://github.com/andulv/pi-livecraft/tree/2e86b71) and [upstream OpenUI](https://github.com/thesysdev/openui/tree/main/packages/lang-core). Livecraft locked Lang 1.2.1 and React UI 0.20.3. This uses `@openuidev/lang-core` 1.4.3 for OpenUI statement and expression parsing, with a small Roam-specific component catalog instead of a second React design system. Following upstream's 1.4 signature work, the same schema supplies positional names, optionality, validation and correction hints for invalid calls. A static subset avoids executing actions or silently submitting an incomplete streaming form. This isn't a general-purpose renderer of Livecraft fences or stock `react-ui` programs.

```sh
npm ci --ignore-scripts
npm run check
npm test
npm run test:page  # Chrome/Chromium; set CHROMIUM_BIN if needed
```

Tests use temporary Pis and a scripted model. `PI_ROAM_SHOTS` can name an existing directory for page screenshots. To assess tool choice with a real model, start fresh sessions without mentioning OpenUI: compare measured results with drill-downs, plan a rollout needing percentage/date/alerts, and ask one plain factual question. Look for a display card, a mixed form and plain text respectively.
