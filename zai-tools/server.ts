import {
  bool,
  contribute,
  defineFacet,
  invalid,
  method,
  nul,
  obj,
  str,
  ThingId,
  union,
  type Context,
  type Ctx,
  type PiRoamPrincipal,
} from "@earendil-works/pi-roam/v1";
import { McpServerId, McpServerKind } from "@earendil-works/pi-roam/v1/mcp";
import {
  makeThing,
  Things,
  thingServer,
} from "@earendil-works/pi-roam/v1/server";
import { McpSignInSources } from "@earendil-works/pi-roam/v1/server/mcp";
import { Secrets, withSecret } from "@earendil-works/pi-roam/v1/server/secrets";
import { Account, ServiceName, Summary, messages } from "./contract.ts";
import { zaiPlugin as plugin } from "./plugin.ts";
import {
  services,
  endpoint,
  validKey,
  serial,
  type Service,
} from "./services.ts";

const credential = union([obj({ thing: ThingId, token: str() }), nul()]);
const server = union([McpServerId, nul()]);
const state = obj({
  credential,
  search: server,
  reader: server,
  zread: server,
});
const saved = plugin.document("settings", {
  version: 1,
  schema: state,
  persist: true,
  checkpointWhen: () => true,
  initial: () => ({
    credential: null,
    search: null,
    reader: null,
    zread: null,
  }),
});
// Server-local only. The UI receives Summary, never a secret or vault reference.
const Store = plugin.local("store", {
  version: 1,
  params: {},
  members: {
    current: state,
    summary: Summary,
    save: method(obj({ thing: ThingId, key: str() })),
    disconnect: method(obj({ thing: ThingId })),
    toggle: method(obj({ service: ServiceName, on: bool() })),
    gone: method(obj({ service: ServiceName, id: McpServerId })),
  },
});
const source = (service: Service) => plugin.id(service);
type Request = Ctx<PiRoamPrincipal>;

export default defineFacet((host) => {
  host.serve(Store, (_params, self) => {
    const doc = self.document(saved);
    const vault = self.get(Secrets, {});
    const things = self.get(Things, {});
    const queue = serial();
    const remove = async (service: Service, ctx: Request) => {
      const thing = doc.value[service];
      if (!thing) return;
      if ((await things.nameOf({ thing }, ctx)) !== null)
        await things.remove({ thing }, ctx);
      await doc.change((d) => {
        if (d[service] === thing) d[service] = null;
      }, ctx);
    };
    self.open(
      async (ctx) => {
        const cred = doc.value.credential;
        if (cred)
          await vault.keepOnly(
            { thing: cred.thing, tokens: [cred.token] },
            ctx,
          );
      },
      () => {},
    );
    return {
      current: doc,
      summary: self.derive([doc], ([d]) => ({
        saved: !!d.credential,
        search: d.search,
        reader: d.reader,
        zread: d.zread,
      })),
      save: ({ thing, key }, ctx) =>
        queue(async () => {
          if (!validKey(key))
            throw invalid("args", "Invalid Z.AI key", {
              message: messages.message("invalid"),
            });
          const value = new TextEncoder().encode(key);
          try {
            const token = await vault.put({ thing, value }, ctx);
            await doc.change((d) => {
              d.credential = { thing, token };
            }, ctx);
            await vault.keepOnly({ thing, tokens: [token] }, ctx);
          } finally {
            value.fill(0);
          }
          return null;
        }),
      disconnect: ({ thing }, ctx) =>
        queue(async () => {
          await doc.change((d) => {
            d.credential = null;
          }, ctx);
          await vault.keepOnly({ thing, tokens: [] }, ctx);
          for (const service of services) await remove(service, ctx);
          return null;
        }),
      toggle: ({ service, on }, ctx) =>
        queue(async () => {
          if (!on) {
            await remove(service, ctx);
            return null;
          }
          if (!doc.value.credential)
            throw invalid("args", "Missing Z.AI key", {
              message: messages.message("signedOut"),
            });
          const workspace = await things.pi({}, ctx);
          const input = {
            transport: { kind: "http" as const, url: endpoint(service) },
            source: source(service),
          };
          const { thing } = await makeThing(
            things,
            McpServerKind,
            {
              workspace,
              name: `zai_${service}`,
              input,
              by: { kind: "plugin", plugin: plugin.name },
              key: plugin.id(`mcp-${service}`),
            },
            ctx,
          );
          await doc.change((d) => {
            d[service] = thing;
          }, ctx);
          return null;
        }),
      gone: async ({ service, id }, ctx) => {
        await doc.change((d) => {
          if (d[service] === id) d[service] = null;
        }, ctx);
        return null;
      },
    };
  });
  thingServer(host, Account, {
    implement: ({ self, thing }) => {
      const store = self.get(Store, {});
      return {
        summary: () => store.summary,
        save: ({ key }, ctx) => store.save({ thing, key }, ctx),
        toggle: (args, ctx) => store.toggle(args, ctx),
        disconnect: (ctx) => store.disconnect({ thing }, ctx),
      };
    },
  });
  contribute(host, plugin.id("sources"), (self) => {
    const store = self.get(Store, {});
    const vault = self.get(Secrets, {});
    self.contribute(
      McpSignInSources,
      services.map((service) => {
        const changes = self.derive([store.current], ([d]) =>
          d[service] ? (d.credential?.token ?? "") : "",
        );
        return {
          source: source(service),
          maker: plugin.name,
          label: messages.message("title"),
          signedOut: messages.message("signedOut"),
          url: () => endpoint(service),
          changes,
          token: async (context: Context) => {
            const d = store.current.value;
            if (!d.credential || !d[service]) return undefined;
            const token = d.credential.token;
            const key = await withSecret(
              vault,
              d.credential,
              (bytes) => new TextDecoder().decode(bytes),
              context,
            );
            return changes.value === token ? key : undefined;
          },
          gone: async (id: McpServerId, ctx: Request) => {
            await store.gone({ service, id }, ctx);
          },
        };
      }),
    );
  });
});
