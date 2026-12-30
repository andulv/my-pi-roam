import {
  admin,
  bool,
  method,
  obj,
  oneOf,
  str,
  viewer,
  nul,
  union,
} from "@earendil-works/pi-roam/v1";
import { McpServerId } from "@earendil-works/pi-roam/v1/mcp";
import { zaiPlugin } from "./plugin.ts";
import { services } from "./services.ts";

export const messages = zaiPlugin.messages({
  en: {
    title: "Z.AI Tools",
    read: "View services",
    edit: "Manage the Coding Plan key and services",
    signedOut: "Set a Coding Plan key in Global settings → Z.AI Tools.",
    invalid: "Enter the Coding Plan API key only, without a Bearer prefix.",
    search: "Web Search Prime",
    reader: "Web Reader",
    zread: "Zread · GitHub repositories",
    key: "Coding Plan API key",
    saved: "Key saved in Pi’s vault",
    missing: "No key saved",
    save: "Save key",
    replace: "Replace key",
    remove: "Disconnect",
    confirm: "Disconnect Z.AI Tools?",
    warning:
      "Remove the saved key and all three managed MCP connections. This affects every session.",
    services: "Services",
    global:
      "Enabling a service adds a global MCP server. Queries go to Z.AI and count against your plan. Turning it off removes that server and its local settings.",
    local:
      "These are separate MCP servers. Disable an inherited service here without affecting other sessions. Switch it back on to inherit again.",
    none: "No services enabled. An administrator can enable them in Global settings.",
    test: "Test connection",
    connected: (n: number) => `Connected · ${n} tools`,
    connecting: "Connecting…",
    failed: "Connection failed · check the key and plan",
    signIn: "Sign-in required · check the key",
    hidden: "Disabled here",
    inherited: "Inherited",
    here: "Managed here",
    check: "Testing reconnects and lists tools without making a search.",
  },
});
export const ServiceName = oneOf(...services);
const id = union([McpServerId, nul()]);
export const Summary = obj({
  saved: bool(),
  search: id,
  reader: id,
  zread: id,
});
export const Account = zaiPlugin.thing("account", {
  version: 1,
  seed: { name: "Z.AI Tools", input: {} },
  input: obj({}),
  state: { summary: Summary },
  methods: {
    save: method(obj({ key: str({ max: 4096 }) })),
    disconnect: method(),
    toggle: method(obj({ service: ServiceName, on: bool() })),
  },
  ticks: {
    read: {
      label: messages.message("read"),
      for: "people",
      atLeast: viewer,
      gives: ["summary"],
    },
    edit: {
      label: messages.message("edit"),
      for: "people",
      atLeast: admin,
      gives: ["read", "save", "disconnect", "toggle"],
    },
  },
});
