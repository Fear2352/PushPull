"use client";

import { useEffect, useState } from "react";

import { Select } from "@/components/ui/select";

import {
  STATS_RANGE_PRESETS,
  type StatsRangePreset,
} from "./dateRangePresets";

/**
 * Date-range control for /stats. Two variants driven by `matchMedia`:
 *
 * - Desktop (>900 px): pill-button group, one chip per preset.
 * - Tablet / phone (≤900 px): canonical `<Select>` dropdown so the six
 *   presets stop wrapping to a ragged two-row cluster (UI Polish
 *   Phase 34.2, closes MT-96).
 *
 * The `<Select>` picks up `modal={false}` from the canonical wrapper
 * (Phase 33 / MT-97) so opening it doesn't trigger the body
 * scroll-lock jump.
 */

const MOBILE_QUERY = "(max-width: 900px)";

const RANGE_SELECT_OPTIONS = STATS_RANGE_PRESETS.map((preset) => ({
  value: preset.id,
  label: preset.label,
}));

export interface StatsRangeSelectorProps {
  value: StatsRangePreset;
  onValueChange: (next: StatsRangePreset) => void;
}

export function StatsRangeSelector({
  value,
  onValueChange,
}: StatsRangeSelectorProps) {
  const [isNarrow, setIsNarrow] = useState(() => {
    if (typeof window === "undefined") return false;
    return window.matchMedia(MOBILE_QUERY).matches;
  });

  useEffect(() => {
    if (typeof window === "undefined") return;
    const media = window.matchMedia(MOBILE_QUERY);
    const handler = (event: MediaQueryListEvent) => setIsNarrow(event.matches);
    media.addEventListener("change", handler);
    return () => media.removeEventListener("change", handler);
  }, []);

  if (isNarrow) {
    return (
      <div className="stats-range-selector" data-variant="select">
        <Select<StatsRangePreset>
          options={RANGE_SELECT_OPTIONS}
          value={value}
          onValueChange={onValueChange}
          aria-label="Date range"
          className="stats-range-select"
        />
      </div>
    );
  }

  return (
    <div
      className="stats-range-selector"
      role="group"
      aria-label="Date range"
      data-variant="chips"
    >
      {STATS_RANGE_PRESETS.map((preset) => (
        <button
          key={preset.id}
          type="button"
          className="stats-range-chip"
          data-active={value === preset.id ? "true" : undefined}
          onClick={() => onValueChange(preset.id)}
          aria-pressed={value === preset.id}
        >
          {preset.label}
        </button>
      ))}
    </div>
  );
}
