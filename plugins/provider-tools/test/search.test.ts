import { test } from "node:test";
import assert from "node:assert/strict";
import { withSearch } from "../search.ts";

const api = { api: "openai-responses", baseUrl: "https://api.openai.com/v1" };
const codex = { api: "openai-codex-responses", baseUrl: "https://chatgpt.com/backend-api" };
const search = { type: "web_search" };

test("independent choices across sessions and APIs", () => {
  const a = ["codex"], b = ["search"];
  for (const [model, enabled, disabled] of [[api,a,b], [codex,b,a]] as const) {
    assert.deepEqual(withSearch(model, {}, enabled)?.payload.tools, [search]);
    assert.equal(withSearch(model, {}, disabled), undefined);
    assert.equal(withSearch(model, {}, ["codex", "search", "manage"]), undefined);
  }
});
test("preserves native and client tools without mutating or duplicating", () => {
  const body = { tools: [{ type: "function", name: "read" }], model: "test" };
  const result = withSearch(api, body, [])?.payload;
  assert.deepEqual(result, { ...body, tools: [...body.tools, search] });
  assert.equal(body.tools.length, 1);
  assert.equal(withSearch(api, result, []), undefined);
  assert.equal(withSearch(api, { tools: [{ type: "web_search_preview" }] }, []), undefined);
});
test("skips unknown endpoints, mismatched APIs and tool opt-outs", () => {
  assert.equal(withSearch({ ...api, baseUrl: "https://example.org" }, {}, []), undefined);
  assert.equal(withSearch({ ...api, api: codex.api }, {}, []), undefined);
  assert.equal(withSearch(api, {tool_choice: "none"}, []), undefined);
});

const claude = { api: "anthropic-messages", baseUrl: "https://api.anthropic.com" };
test("Claude is independently gated and bounded", () => {
  const read = {name: "read", input_schema: {type: "object"}};
  assert.deepEqual(withSearch(claude, {tools:[read]}, ["search", "codex"])?.payload.tools,
    [read, {type: "web_search_20250305", name: "web_search", max_uses: 3}]);
  assert.equal(withSearch(claude, {}, ["anthropic"]), undefined);
  assert.equal(withSearch({...claude, baseUrl:"https://api.anthropic.com.example.org"}, {}, []), undefined);
  assert.equal(withSearch(claude, {tool_choice:{type:"none"}}, []), undefined);
  assert.equal(withSearch(claude, {tools:[{name:"web_search"}]}, []), undefined);
  assert.equal(withSearch(claude, {tools:[{type:"web_search_20260209"}]}, []), undefined);
});

test("all eight v1 configurations preserve old choices and opt out of Claude", async () => {
  const { migrateSwitches } = await import("../migration.ts");
  for (let i=0; i<8; i++) {
    const old = ["search", "codex", "manage"].filter((_, n) => i & (1 << n));
    const off = migrateSwitches(old);
    assert.deepEqual(off, [...old, "anthropic"]);
    assert.equal(withSearch(claude, {}, off), undefined);
  }
});
