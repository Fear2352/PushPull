import { describe, it, expect } from "vitest";
import {
  DEFAULT_STATS_RANGE,
  STATS_RANGE_PRESETS,
  computeDateRange,
  parseRangePreset,
  toIsoDate,
} from "@/components/stats/dateRangePresets";

describe("parseRangePreset", () => {
  it("returns the default when the raw value is missing", () => {
    expect(parseRangePreset(null)).toBe(DEFAULT_STATS_RANGE);
  });

  it("returns the default when the raw value is unknown", () => {
    expect(parseRangePreset("fortnight")).toBe(DEFAULT_STATS_RANGE);
  });

  it("returns the matching preset for known values", () => {
    for (const preset of STATS_RANGE_PRESETS) {
      expect(parseRangePreset(preset.id)).toBe(preset.id);
    }
  });
});

describe("toIsoDate", () => {
  it("formats a date as YYYY-MM-DD in local timezone", () => {
    const date = new Date(2026, 3, 8); // April 8, 2026 local
    expect(toIsoDate(date)).toBe("2026-04-08");
  });

  it("zero-pads single-digit months and days", () => {
    const date = new Date(2026, 0, 3);
    expect(toIsoDate(date)).toBe("2026-01-03");
  });
});

describe("computeDateRange", () => {
  const now = new Date(2026, 3, 8); // 2026-04-08

  it("returns null for the 'all' preset", () => {
    expect(computeDateRange("all", now)).toBeNull();
  });

  it("returns a same-day range for 'day'", () => {
    expect(computeDateRange("day", now)).toEqual({
      from: "2026-04-08",
      to: "2026-04-08",
    });
  });

  it("returns a 7-day inclusive window for 'week'", () => {
    expect(computeDateRange("week", now)).toEqual({
      from: "2026-04-02",
      to: "2026-04-08",
    });
  });

  it("returns a 30-day window for 'month'", () => {
    expect(computeDateRange("month", now)).toEqual({
      from: "2026-03-10",
      to: "2026-04-08",
    });
  });

  it("returns a 90-day window for 'quarter'", () => {
    expect(computeDateRange("quarter", now)).toEqual({
      from: "2026-01-09",
      to: "2026-04-08",
    });
  });

  it("returns a ~1-year window for 'year'", () => {
    const range = computeDateRange("year", now);
    expect(range?.to).toBe("2026-04-08");
    // One-year window — from = 2025-04-09 (365 days inclusive)
    expect(range?.from).toBe("2025-04-09");
  });
});
