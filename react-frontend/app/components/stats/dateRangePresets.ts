// Date range presets for the /stats page date selector.
// Presets drive both the muscle volume query and the exercise summaries
// query so the whole page stays in sync on a single selection change.
//
// All ranges are inclusive and computed in the user's local timezone.
// The backend validates `Y-m-d` and `to >= from`.

export type StatsRangePreset =
  | "day"
  | "week"
  | "month"
  | "quarter"
  | "year"
  | "all";

export const STATS_RANGE_PRESETS: {
  id: StatsRangePreset;
  label: string;
}[] = [
  { id: "day", label: "Day" },
  { id: "week", label: "Week" },
  { id: "month", label: "Month" },
  { id: "quarter", label: "Quarter" },
  { id: "year", label: "Year" },
  { id: "all", label: "All" },
];

export const DEFAULT_STATS_RANGE: StatsRangePreset = "month";

/** Format a Date as YYYY-MM-DD in the local timezone (matches backend rules). */
export function toIsoDate(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/** Parse a `?range=` query value to a known preset or fall back to default. */
export function parseRangePreset(raw: string | null): StatsRangePreset {
  const match = STATS_RANGE_PRESETS.find((p) => p.id === raw);
  return match?.id ?? DEFAULT_STATS_RANGE;
}

/**
 * Compute the `{from, to}` date range for a preset, relative to `now`.
 * The "all" preset returns `null` to signal "no date filter" — the
 * frontend skips the params entirely. All others return an inclusive
 * closed range whose upper bound is today.
 */
export function computeDateRange(
  preset: StatsRangePreset,
  now: Date = new Date(),
): { from: string; to: string } | null {
  const to = new Date(now);
  const from = new Date(now);

  switch (preset) {
    case "day":
      // Single day — today.
      break;
    case "week":
      from.setDate(from.getDate() - 6); // 7-day inclusive window.
      break;
    case "month":
      from.setDate(from.getDate() - 29); // 30-day window.
      break;
    case "quarter":
      from.setDate(from.getDate() - 89); // 90-day window.
      break;
    case "year":
      from.setFullYear(from.getFullYear() - 1);
      from.setDate(from.getDate() + 1);
      break;
    case "all":
      return null;
  }

  return {
    from: toIsoDate(from),
    to: toIsoDate(to),
  };
}
