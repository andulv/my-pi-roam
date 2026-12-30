import assert from "node:assert/strict";
import test from "node:test";
import { citations } from "../citations.ts";
import { joinAnswer } from "../answer.ts";
import { observe } from "../stream.ts";
import type { Models } from "@earendil-works/pi-roam/v1/worker";
const url = "https://example.org/docs";
const message = (...texts: string[]) => ({ stopReason: "stop" as const, content: texts.map(text => ({type:"text" as const,text})) });
function claude(refs: ReturnType<typeof citations>, index: number, text: string, urls: string[]) {
  refs.event({type:"content_block_start",index,content_block:{type:"text",text:""}});
  for (const url of urls) refs.event({type:"content_block_delta",index,delta:{type:"citations_delta",citation:{type:"web_search_result_location",url}}});
  refs.event({type:"content_block_delta",index,delta:{type:"text_delta",text}});
}
test("Claude: inline, deduplicated links before list breaks, not search result indexes", () => {
  const refs = citations();
  claude(refs, 2, "- Parent\n  - ", []);
  claude(refs, 4, "One.\n", [url,url,"javascript:alert(1)"]);
  claude(refs, 5, "  - Two.", [url]);
  const m = message("- Parent\n  - ","One.\n","  - Two.");
  refs.apply(m);
  assert.deepEqual(joinAnswer(m.content),message(`- Parent\n  - One. [[1]](${url})\n  - Two. [[1]](${url})`).content);
});
test("Responses: Unicode offsets and no duplication of existing links", () => {
  const refs = citations();
  const text = `🌍 Fact. More [docs](${url})`;
  refs.event({type:"response.output_item.done",output_index:1,item:{type:"message",content:[{type:"output_text",text,annotations:[7,Array.from(text).length].map(end_index=>({type:"url_citation",url,end_index}))}]}});
  const m = message(text);
  refs.apply(m);
  assert.equal(m.content[0].text,`🌍 Fact. [[1]](${url}) More [docs](${url})`);
});
test("no guessing if normalized text differs or a URL is unsafe", () => {
  for (const [raw, link] of [["different",url],["answer","file:///tmp/test"],["answer","https://host/x)\n[more](evil"]]) {
    const refs = citations(); claude(refs,0,raw,[link]); const m = message("answer"); refs.apply(m);
    assert.deepEqual(m,message("answer"));
  }
});
test("invocation-local observer preserves previous callback, restores getter and isolates streams", () => {
  const events: unknown[] = [];
  const models = {streamSimple(_m:unknown,_c:unknown,o:{onProviderStreamEvent:(e:unknown)=>void}) {o.onProviderStreamEvent(42)}} as unknown as Models;
  const a = {get models(){return models}}, b = {get models(){return models}};
  observe(a, e=>events.push(e));
  assert.equal(b.models,models);
  a.models.streamSimple({api:"anthropic-messages",baseUrl:"https://api.anthropic.com"} as never,{messages:[]},{onProviderStreamEvent:()=>{events.push("original")}});
  assert.deepEqual(events,[42,"original"]); assert.equal(a.models,models);
});
