import { test } from "node:test";
import assert from "node:assert/strict";
import { formatter, joinAnswer } from "../answer.ts";
const text = (text: string) => ({type: "text" as const, text});

test("split nested bullets remain inline and intentional paragraphs survive", () => {
  const parts = ["- **Themes**\n  - ", "Jade", " and Clay.", "\n  - ", "Graphite.", "\n\nNext paragraph."].map(text);
  const result = joinAnswer(parts);
  assert.deepEqual(result, [text("- **Themes**\n  - Jade and Clay.\n  - Graphite.\n\nNext paragraph.")]);
  assert.equal(parts[0].text, "- **Themes**\n  - ");
  assert.equal(joinAnswer(result), result);
});

test("signed text, thinking and tool boundaries are preserved", () => {
  const parts = [text("A"), {...text("B"), textSignature:"signed"}, text("C"),
    {type:"thinking" as const,thinking:"thought"}, text("D"),
    {type:"toolCall" as const,id:"1",name:"read",arguments:{}},text("E")];
  assert.equal(joinAnswer(parts), parts);
});

test("only direct Claude completions are joined, with independent concurrent requests", () => {
  const f = formatter();
  const model = { api: "anthropic-messages", baseUrl: "https://api.anthropic.com" };
  const reply = () => ({api: model.api, stopReason: "stop" as const, content: [text("- "), text("Item")]});
  const direct = {}, proxy = {}, other = {};
  f.request(direct, model);
  f.request(proxy, {...model, baseUrl: "https://example.org"});
  f.request(other, {...model, api: "openai-responses"});
  const result = reply();
  f.response(direct, result);
  assert.deepEqual(result.content, [text("- Item")]);
  for (const key of [proxy, other, direct, {}]) {
    const result = reply();
    f.response(key, result);
    assert.deepEqual(result, reply());
  }
  f.request(direct, model);
  const partial = {...reply(), stopReason: "toolUse" as const};
  f.response(direct, partial);
  assert.deepEqual(partial.content, reply().content);
});
