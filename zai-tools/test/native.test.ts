import assert from "node:assert/strict";
import { test } from "node:test";
import {
  BACKGROUND_CONTEXT as context,
  until,
  type IdOf,
} from "@earendil-works/pi-roam/v1";
import {
  within,
  testServer,
  thingsStore,
  owner,
  person,
} from "@earendil-works/pi-roam/v1/testing";
import { McpServerKind } from "@earendil-works/pi-roam/v1/mcp";
import { Account } from "../contract.ts";
import { services, endpoint } from "../services.ts";

test("isolated Pi: admin, vault, all three MCP services, replacement and disconnect", async (t) => {
  const auth = new Set<string>();
  const original = globalThis.fetch;
  t.mock.method(
    globalThis,
    "fetch",
    async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input instanceof Request ? input.url : input);
      if (url.startsWith("https://api.z.ai/")) {
        if (init?.method !== "POST") return new Response(null, { status: 405 });
        const req = JSON.parse(String(init.body));
        auth.add(`${url} ${new Headers(init.headers).get("Authorization")}`);
        if (req.id == null) return new Response(null, { status: 202 });
        const result =
          req.method === "initialize"
            ? {
                protocolVersion: req.params.protocolVersion,
                serverInfo: { name: "mock", version: "1.0" },
                capabilities: { tools: {} },
              }
            : {
                tools: [
                  { name: "webSearchPrime", inputSchema: { type: "object" } },
                ],
              };
        return Response.json({ jsonrpc: "2.0", id: req.id, result });
      }
      return original(input, init);
    },
  );
  const app = await testServer({ plugins: [process.cwd()] }, context);
  t.after(() => app.close(context));
  const store = await thingsStore(app.host, context);
  const workspace = store.pi;
  const principal = await owner(app, context);
  const viewer = await person(
    app,
    { name: "Viewer", in: [workspace], role: "viewer" },
    context,
  );
  let rows = await store.placesIn(workspace, context);
  for (let i = 0; i < 100 && !rows.some((r) => r.kind === Account.name); i++) {
    await new Promise((resolve) => setTimeout(resolve, 20));
    rows = await store.placesIn(workspace, context);
  }
  const thing = rows.find((r) => r.kind === Account.name)?.thing as IdOf<
    typeof Account
  >;
  if (!thing)
    console.log(
      app.errors,
      rows.map((x) => x.kind),
    );
  assert.ok(thing);
  await app.host.root(
    async (ctx) => {
      const ref = await ctx.get(Account.contract, { workspace, thing });
      assert.equal(ref.save, undefined);
    },
    context,
    { principal: viewer },
  );
  await app.host.root(
    async (ctx) => {
      const ref = await ctx.get(Account.contract, { workspace, thing });
      await assert.rejects(ref.toggle!({ service: "search", on: true }, ctx));
      await assert.rejects(ref.save!({ key: "Bearer invalid" }, ctx));
      await ref.save!({ key: "dummy-testing-key" }, ctx);
      for (const service of services)
        await ref.toggle!({ service, on: true }, ctx);
      const summary = await until(
        ref.summary!,
        (s) => !!s.search,
        within("active server", ctx),
      );
      const mcp = await ctx.get(McpServerKind.contract, {
        workspace,
        thing: summary.search!,
      });
      await until(
        mcp.status!,
        (s) => s.kind === "connected",
        within("mock connection", ctx),
      );
      await until(
        mcp.tools!,
        (list) => list.some((tool) => tool.name === "webSearchPrime"),
        within("mock listing", ctx),
      );
      assert.ok(auth.has(`${endpoint("search")} Bearer dummy-testing-key`));
      await ref.save!({ key: "dummy-replacement-key" }, ctx);
      for (
        let i = 0;
        i < 80 &&
        !auth.has(`${endpoint("search")} Bearer dummy-replacement-key`);
        i++
      )
        await new Promise((resolve) => setTimeout(resolve, 20));
      assert.ok(auth.has(`${endpoint("search")} Bearer dummy-replacement-key`));
      assert.equal(
        (await store.placesIn(workspace, context)).length,
        rows.length + 3,
      );
      await ref.toggle!({ service: "reader", on: false }, ctx);
      await ref.disconnect!(ctx);
      await until(
        ref.summary!,
        (s) => !s.saved && !s.search && !s.reader && !s.zread,
        within("disconnected", ctx),
      );
      assert.equal(
        (await store.placesIn(workspace, context)).length,
        rows.length,
      );
    },
    context,
    { principal },
  );
  assert.deepEqual(app.errors, []);
});
