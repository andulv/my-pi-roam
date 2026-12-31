import { defineFacet } from "@earendil-works/pi-roam/v1";
import { switchesValue } from "@earendil-works/pi-roam/v1/harness";
import { serveRequestTypes } from "@earendil-works/pi-roam/v1/server";
import { serveToolSwitches } from "@earendil-works/pi-roam/v1/server/harness";
import { Kind, names, Questions } from "./contract.ts";
import { openui } from "./plugin.ts";

const switches = openui.thingValue(Kind, "switches", switchesValue(names));
export default defineFacet((host, self) => {
	serveToolSwitches(host, Kind, names, switches);
	serveRequestTypes(self, [Questions]);
});
