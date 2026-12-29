import LogHubClient from "./LogHubClient";

/**
 * /log — the workout logging hub.
 *
 * Server component wrapper; the full UI (IDB draft carousel, calendar
 * heatmap, Log Workout dialog, delete-draft flow) lives in the client
 * child because IDB and the router hooks need browser APIs.
 */
export default function LogHubPage() {
  return <LogHubClient />;
}
