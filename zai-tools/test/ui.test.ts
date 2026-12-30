import assert from "node:assert/strict";
import { test } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import {
  openPage,
  owner,
  DESKTOP,
  thingsStore,
  targetPath,
} from "@earendil-works/pi-roam/v1/testing";
import { Account } from "../contract.ts";

test("Z.AI Tools settings on a clean Pi", async (t) => {
  const page = await openPage(
    {
      as: owner,
      plugins: [process.cwd()],
      viewport: DESKTOP,
      ownServer: "test vault",
    },
    context,
  );
  t.after(() => page.close(context));
  const store = await thingsStore(page.server.host, context);
  const workspace = store.pi;
  const thing = (await store.placesIn(workspace, context)).find(
    (r) => r.kind === Account.name,
  )?.thing;
  assert.ok(thing);
  await page.open(
    targetPath(
      [workspace],
      { kind: "thing", workspace, thing },
      { kind: "settings" },
    ),
  );
  const b = page.browser;
  for (
    let i = 0;
    i < 60 &&
    !(await b.evaluate(
      `document.querySelector('input[type=password]')!==null`,
    ));
    i++
  )
    await new Promise((resolve) => setTimeout(resolve, 100));
  assert.deepEqual(b.errors, []);
  const text = await b.evaluate<string>("document.body.innerText");
  assert.match(text, /Web Search Prime/);
  assert.match(text, /Web Reader/);
  assert.match(text, /Zread/);
  await b.type("input[type=password]", "not-a-live-key");
  await b.evaluate(
    `Array.from(document.querySelectorAll('button')).find(b=>b.textContent.includes('Save key')).click()`,
  );
  await b.wait(`document.body.innerText.includes('Key saved')`);
  assert.equal(
    await b.evaluate(`document.querySelector('input[type=password]').value`),
    "",
  );
  assert.deepEqual(b.errors, []);
});
