// Web contract for `catherder.subscriptions`: the session `sidePart` token so other parts can open the pane, and the
// panel's modal route over any page.

import { plugin } from "@earendil-works/pi-roam/v1/web";

const subscriptionsWeb = plugin("catherder.subscriptions");

/** The session-area Subscriptions split/tab pane (`~side/catherder.subscriptions.pane`). */
export const SubscriptionsPane = subscriptionsWeb.sidePart<undefined>("pane");

/** The panel over whatever page shows (`?modal=catherder.subscriptions.panel`), where no session area is. */
export const SubscriptionsModalRoute = subscriptionsWeb.modalRoute("panel");
