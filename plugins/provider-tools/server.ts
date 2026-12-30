import { defineFacet } from "@earendil-works/pi-roam/v1";
import { switchesValue } from "@earendil-works/pi-roam/v1/harness";
import { serveToolSwitches } from "@earendil-works/pi-roam/v1/server/harness";
import { migrateSwitches } from "./migration.ts";
import { Kind, names, providerTools } from "./contract.ts";

const value = providerTools.thingValue(Kind, "switches", {
  ...switchesValue(names), version: 2, migrate: migrateSwitches,
});
export default defineFacet((host) => {
  serveToolSwitches(host, Kind, names, value);
});
