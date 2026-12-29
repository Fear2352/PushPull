import StatsClient from "./StatsClient";

/**
 * /stats — Phase 18. Server component wrapper; the full UI (date range
 * selector, heatmap, ranked muscle list, exercise performance list with
 * expandable cards + lazy-loaded Recharts) lives in the client child
 * because every data flow depends on browser state (useSearchParams,
 * useQuery, hover state, localStorage weight unit).
 */
export default function StatsPage() {
  return <StatsClient />;
}
