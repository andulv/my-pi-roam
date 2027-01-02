import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { it } from "node:test";
import { checkReply, defaults, message, type Values, valid } from "../answers.ts";
import { askDescription, chart, guidance, mixed, showDescription } from "../guidance.ts";
import { compile, MAX_SOURCE, stepsOf } from "../program.ts";

it("keeps direct tool examples short and executable, including mixed controls", () => {
	assert.ok(askDescription.includes(mixed));
	assert.ok(showDescription.includes(chart));
	assert.deepEqual(
		compile(mixed, true).fields.map((f) => f.kind),
		["Slider", "Switch"],
	);
	assert.equal(compile(chart).items[0].kind, "BarChart");
	assert.ok(askDescription.length + showDescription.length < 500);
	assert.equal(guidance(false, false), undefined);
	assert.ok(!guidance(false, true)?.includes("ask_user_question"));
	assert.ok(!guidance(true, false)?.includes("show_openui"));
});

it("accepts Livecraft Questions with described, recommended and free-text options", () => {
	const ui = `root = Questions([areas, checks], "Refactor", "Start")
areas = Question("areas", "Scope?", [web, "API"], true, true)
web = QuestionOption("web", "UI", "The cards", true)
checks = Question("checks", "Run tests?", ["Yes", "No"])`;
	const program = compile(ui, true);
	const values = defaults(program.fields);
	assert.deepEqual(values, { areas: ["web"], checks: "" });
	const reply = { cancelled: false, values, action: "Start", comment: " Only staging " };
	assert.throws(() => checkReply(program, reply), /checks/);
	values.checks = "Maybe";
	assert.throws(() => checkReply(program, reply), /checks/);
	values.checks = "No";
	values.areas = ["web", "Documentation"];
	checkReply(program, reply);
	assert.equal(message(reply), 'Start\nareas: ["web","Documentation"]\nchecks: No\ncomment: Only staging');
	for (const invalid of [[], [""], ["a", "b"], ["web", "web"], "web"]) assert.ok(!valid(program.fields[0], invalid));
});

it("uses typed defaults across steps, validates all fields and accepts only offered actions", () => {
	const ui = `root = Wizard("Setup", [Step("Who", [Input("person", "Name", "Ada", true), Select("role", "Role", ["Admin", "Member"], "Member")]),
 Step("What", [Switch("remote", "Remote?"), Slider("days", "Days", 0, 5, 0, 0.5), Chips("tools", "Tools", ["Git", "IDE"], ["Git"], true), DatePicker("date", "Start", "2028-02-29")])], ["Apply", "Save for later"])`;
	const program = compile(ui, true);
	assert.ok(program.form);
	assert.equal(stepsOf(program.form).length, 2);
	const values = defaults(program.fields);
	const reply = { cancelled: false, action: "Apply", values };
	assert.deepEqual(values, {
		person: "Ada",
		role: "Member",
		remote: false,
		days: 0,
		tools: ["Git"],
		date: "2028-02-29",
	});
	checkReply(program, reply);
	assert.match(message(reply), /remote: false\ndays: 0/);
	const invalidValues: Values[] = [
		{ date: "2027-02-29" },
		{ days: 1.2 },
		{ days: -1 },
		{ remote: "true" },
		{ role: "Owner" },
		{ person: "  " },
		{ tools: [] },
		{ unknown: "smuggled" },
	];
	for (const bad of invalidValues) {
		assert.throws(() => checkReply(program, { ...reply, values: { ...values, ...bad } }));
	}
	assert.throws(() => checkReply(program, { ...reply, action: "Delete" }));
	assert.throws(() => checkReply(program, { ...reply, cancelled: true }));
	const cancel = { cancelled: true, values: {}, comment: "Not now" };
	checkReply(program, cancel);
	assert.equal(message(cancel), "The user cancelled the questions.\ncomment: Not now");
});

it("rejects broken or ambiguous programs rather than dropping a field", () => {
	for (const ui of [
		'root = Stack([TextContent("No way to reply")])',
		"root = Questions([])",
		'root = Question("x", "?", ["a"])',
		'root = Questions([Question("x", "?", [])])',
		'root = Form("A", [Switch("x", "X"), Input("x", "Y")])',
		'root = Form("A", [Input("__proto__", "X")])',
		'root = Form("A", [Input("x", "X")], "Cancel")',
		'root = Form("A", [Slider("x", "X", 0, 10, 3, 2)])',
		'root = Form("A", [Select("x", "X", ["a"], "other")])',
		'root = Form("A", [Bad("x")])',
		'root = Form("A", [Switch("x", "X", "true")])',
		'root = Form("A", [missing])',
		'root = Form("A", [root])',
		`root = Stack([a,a])\na = Form("A", [Switch("x","X")])`,
		`${mixed}\nx = Input("lost", "Lost")`,
		`${mixed}\n${mixed}`,
		`${mixed} z = 1`,
		mixed.slice(0, -1),
		`root = Stack([DraftPrompt("Go", "Go"), a])\na = Form("A", [Switch("x", "X")])`,
	])
		assert.throws(() => compile(ui, true), ui);
	for (const ui of [
		"root = TextContent($state)",
		'root = Query("lookup")',
		'root = TextContent("x") OpenURL("bad")',
		'root = Table([Col("A", [1]),Col("B",[1,2])])',
		'root = BarChart("Speed", ["A"], [2, 3])',
		"root = Stack([a,a])\na = [b,b]\nb = [c,c]\nc = [d,d]\nd = [e,e]\ne = [f,f]\nf = [g,g]\ng = [h,h]\nh = [i,i]\ni = [j,j]\nj = [k,k]\nk = 0",
		"a".repeat(MAX_SOURCE + 1),
	])
		assert.throws(() => compile(ui));
});

it("allows comparison context alongside a decision", () => {
	const ui = `root = Stack([chart, detail, choice])
chart = Table([Col("Plan", ["A","B"]), Col("Cost", [5,9], "number")])
detail = Tabs([TabItem("a", "Basic", [Metric("Seats", 2)]), TabItem("b", "Plus", [Metric("Seats", 8)])])
choice = Form("Plan", [Question("plan", "Which plan?", ["A", "B"]), TextArea("note", "Special requirements")])`;
	assert.equal(compile(ui, true).fields.length, 2);
});

it("compiles the programs in the agent docs", () => {
	const docs = readFileSync(new URL("../README.md", import.meta.url), "utf8");
	const examples = [...docs.matchAll(/```openui\n([^`]+)```/g)];
	assert.equal(examples.length, 4);
	for (const [, ui] of examples) compile(ui);
});
