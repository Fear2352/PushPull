"use client";

import { useMemo, useRef, useState } from "react";
import type { MuscleGroupVolumeEntry } from "@/lib/api/stats";
import {
  BACK_MUSCLES,
  BACK_SILHOUETTE_PATHS,
  FRONT_MUSCLES,
  FRONT_SILHOUETTE_PATHS,
  SILHOUETTE_VIEWBOX,
  type MuscleRegion,
} from "./bodyRegions";

/**
 * Group-level muscle volume heatmap — Feature 04, rebuilt in UI Polish
 * Phase 6.1 (closes MT-20: "blob silhouette").
 *
 * Renders front + back stylised body silhouettes with one coloured
 * region per muscle group. Intensity is RELATIVE to the user's own
 * group-volume range (max = hottest, min = coldest). Groups with zero
 * logged volume stay grey; groups whose backend `svg_region_id` is
 * null don't appear on the silhouette but still show up in the atomic
 * muscle table below.
 *
 * Layout:
 *   - Desktop (≥ 640 px): front + back rendered side-by-side.
 *   - Mobile (< 640 px): one view at a time with a Front/Back flip
 *     toggle so users don't scroll past a tall stacked SVG.
 *
 * The component emits `onGroupClick(groupId, groupName)` so the atomic
 * muscle table can filter-by-group when a region is clicked.
 */

export interface MuscleHeatmapProps {
  groupVolumeData: MuscleGroupVolumeEntry[];
  selectedGroupId?: number | null;
  onGroupClick?: (groupId: number, groupName: string) => void;
  /** Render both silhouettes stacked vertically instead of side-by-side. */
  isCompact?: boolean;
}

/**
 * Continuous blue → green → red ramp via HSL interpolation (Phase 6.2,
 * closes MT-21). Hue 240 (blue) at intensity 0 → hue 120 (green) at 0.5
 * → hue 0 (red) at 1. Saturation + lightness picked to stay legible in
 * both themes; ramp is semantic (volume), not theme-specific.
 *
 * Muscles with no logged volume (`hasVolume=false`) render in the
 * neutral surface tone — visually distinct from "low but nonzero" so
 * the user can tell "untrained" apart from "barely trained".
 */
const RAMP_SATURATION = 70;
const RAMP_LIGHTNESS = 50;

export function intensityToColor(
  intensity: number,
  hasVolume: boolean,
): string {
  if (!hasVolume) return "var(--surface-3)";
  const clamped = Math.max(0, Math.min(1, intensity));
  const hue = 240 - clamped * 240;
  return `hsl(${hue.toFixed(1)}, ${RAMP_SATURATION}%, ${RAMP_LIGHTNESS}%)`;
}

/** Inline gradient string for the legend bar. */
export function rampGradientCss(stops = 7): string {
  const parts: string[] = [];
  for (let i = 0; i < stops; i++) {
    const t = i / (stops - 1);
    const hue = 240 - t * 240;
    parts.push(`hsl(${hue.toFixed(1)}, ${RAMP_SATURATION}%, ${RAMP_LIGHTNESS}%) ${(t * 100).toFixed(0)}%`);
  }
  return `linear-gradient(90deg, ${parts.join(", ")})`;
}

function computeIntensity(
  weightedVolume: number,
  minVolume: number,
  maxVolume: number,
): number {
  if (maxVolume <= 0 || maxVolume === minVolume) return 0;
  return (weightedVolume - minVolume) / (maxVolume - minVolume);
}

function useGroupVolumeIndex(data: MuscleGroupVolumeEntry[]) {
  return useMemo(() => {
    const byRegionId = new Map<string, MuscleGroupVolumeEntry>();
    let minVolume = Number.POSITIVE_INFINITY;
    let maxVolume = 0;
    for (const entry of data) {
      if (entry.svg_region_id) {
        byRegionId.set(entry.svg_region_id, entry);
      }
      if (entry.weighted_volume > maxVolume) maxVolume = entry.weighted_volume;
      if (entry.weighted_volume < minVolume) minVolume = entry.weighted_volume;
    }
    if (!Number.isFinite(minVolume)) minVolume = 0;
    return { byRegionId, minVolume, maxVolume };
  }, [data]);
}

interface TooltipState {
  x: number;
  y: number;
  content: {
    name: string;
    weighted: number;
    raw: number;
  };
}

interface RegionRenderInput {
  region: MuscleRegion;
  entry: MuscleGroupVolumeEntry | undefined;
  intensity: number;
  isSelected: boolean;
}

function SilhouettePanel({
  label,
  regions,
  silhouettePaths,
  byRegionId,
  minVolume,
  maxVolume,
  selectedGroupId,
  onMuscleEnter,
  onMuscleLeave,
  onMuscleClick,
}: {
  label: string;
  regions: MuscleRegion[];
  silhouettePaths: readonly string[];
  byRegionId: Map<string, MuscleGroupVolumeEntry>;
  minVolume: number;
  maxVolume: number;
  selectedGroupId: number | null | undefined;
  onMuscleEnter: (input: RegionRenderInput, event: React.MouseEvent) => void;
  onMuscleLeave: () => void;
  onMuscleClick: (input: RegionRenderInput) => void;
}) {
  const { x, y, width, height } = SILHOUETTE_VIEWBOX;
  return (
    <div className="muscle-heatmap-panel">
      <div className="muscle-heatmap-panel-label">{label}</div>
      <svg
        className="muscle-heatmap-svg"
        viewBox={`${x} ${y} ${width} ${height}`}
        role="img"
        aria-label={`${label} body muscle volume heatmap`}
      >
        <title>{label} body muscle volume heatmap</title>
        <g
          className="muscle-heatmap-silhouette"
          fill="var(--surface-3)"
          stroke="var(--border-2)"
          strokeWidth={0.8}
          strokeLinejoin="round"
        >
          {silhouettePaths.map((d, index) => (
            <path key={`silhouette-${index}`} d={d} />
          ))}
        </g>
        {regions.map((region) => {
          const entry = byRegionId.get(region.regionId);
          const intensity = entry
            ? computeIntensity(entry.weighted_volume, minVolume, maxVolume)
            : 0;
          const isSelected =
            selectedGroupId != null && entry?.muscle_group_id === selectedGroupId;
          const input: RegionRenderInput = {
            region,
            entry,
            intensity,
            isSelected,
          };
          const muscleName = entry?.muscle_group_name ?? region.regionId;
          return (
            <g
              key={region.regionId}
              className="muscle-heatmap-region"
              data-region-id={region.regionId}
              data-selected={isSelected ? "true" : undefined}
              fill={intensityToColor(intensity, entry !== undefined)}
              stroke="var(--border-2)"
              strokeWidth={0.5}
              strokeLinejoin="round"
              onMouseEnter={(e) => onMuscleEnter(input, e)}
              onMouseLeave={onMuscleLeave}
              onClick={() => onMuscleClick(input)}
              aria-label={
                entry
                  ? `${muscleName} — weighted volume ${Math.round(entry.weighted_volume)}`
                  : `${muscleName} — no logged volume`
              }
            >
              {region.paths.map((d, idx) => (
                <path key={idx} d={d} />
              ))}
            </g>
          );
        })}
      </svg>
    </div>
  );
}

export function MuscleHeatmap({
  groupVolumeData,
  selectedGroupId,
  onGroupClick,
  isCompact = false,
}: MuscleHeatmapProps) {
  const { byRegionId, minVolume, maxVolume } =
    useGroupVolumeIndex(groupVolumeData);
  const [tooltip, setTooltip] = useState<TooltipState | null>(null);
  const hoverTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  // Mobile-only: which view to show under the flip toggle. Desktop
  // ignores this and always shows both panels.
  const [mobileView, setMobileView] = useState<"front" | "back">("front");

  const handleMuscleEnter = (
    input: RegionRenderInput,
    event: React.MouseEvent,
  ) => {
    if (!input.entry) return;
    const container = containerRef.current;
    if (!container) return;
    const bounds = container.getBoundingClientRect();
    const x = event.clientX - bounds.left;
    const y = event.clientY - bounds.top;
    if (hoverTimerRef.current) clearTimeout(hoverTimerRef.current);
    hoverTimerRef.current = setTimeout(() => {
      setTooltip({
        x,
        y,
        content: {
          name: input.entry!.muscle_group_name,
          weighted: input.entry!.weighted_volume,
          raw: input.entry!.raw_volume,
        },
      });
    }, 200);
  };

  const handleMuscleLeave = () => {
    if (hoverTimerRef.current) {
      clearTimeout(hoverTimerRef.current);
      hoverTimerRef.current = null;
    }
    setTooltip(null);
  };

  const handleMuscleClick = (input: RegionRenderInput) => {
    if (!input.entry || !onGroupClick) return;
    onGroupClick(input.entry.muscle_group_id, input.entry.muscle_group_name);
  };

  const frontPanel = (
    <SilhouettePanel
      key="front"
      label="Front"
      regions={FRONT_MUSCLES}
      silhouettePaths={FRONT_SILHOUETTE_PATHS}
      byRegionId={byRegionId}
      minVolume={minVolume}
      maxVolume={maxVolume}
      selectedGroupId={selectedGroupId}
      onMuscleEnter={handleMuscleEnter}
      onMuscleLeave={handleMuscleLeave}
      onMuscleClick={handleMuscleClick}
    />
  );
  const backPanel = (
    <SilhouettePanel
      key="back"
      label="Back"
      regions={BACK_MUSCLES}
      silhouettePaths={BACK_SILHOUETTE_PATHS}
      byRegionId={byRegionId}
      minVolume={minVolume}
      maxVolume={maxVolume}
      selectedGroupId={selectedGroupId}
      onMuscleEnter={handleMuscleEnter}
      onMuscleLeave={handleMuscleLeave}
      onMuscleClick={handleMuscleClick}
    />
  );

  return (
    <div
      ref={containerRef}
      className="muscle-heatmap"
      data-layout={isCompact ? "stacked" : "side-by-side"}
    >
      {/* Mobile flip toggle — visible only at < 640 px via CSS. */}
      <div className="muscle-heatmap-flip" role="tablist" aria-label="Body view">
        <button
          type="button"
          role="tab"
          aria-selected={mobileView === "front"}
          className="muscle-heatmap-flip-button"
          data-active={mobileView === "front" ? "true" : undefined}
          onClick={() => setMobileView("front")}
        >
          Front
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={mobileView === "back"}
          className="muscle-heatmap-flip-button"
          data-active={mobileView === "back" ? "true" : undefined}
          onClick={() => setMobileView("back")}
        >
          Back
        </button>
      </div>

      {/* Desktop: render both. Mobile CSS hides one based on data-mobile-view. */}
      <div
        className="muscle-heatmap-panels"
        data-mobile-view={mobileView}
      >
        {frontPanel}
        {backPanel}
      </div>

      {/* Continuous ramp legend — labels the blue→green→red gradient. */}
      <div className="muscle-heatmap-legend" aria-hidden="true">
        <span className="muscle-heatmap-legend-label">Least</span>
        <span
          className="muscle-heatmap-legend-bar"
          style={{ background: rampGradientCss() }}
        />
        <span className="muscle-heatmap-legend-label">Max volume</span>
      </div>

      {tooltip && (
        <div
          className="muscle-heatmap-tooltip"
          style={{
            left: tooltip.x + 12,
            top: tooltip.y + 12,
          }}
          role="tooltip"
        >
          <div className="muscle-heatmap-tooltip-name">
            {tooltip.content.name}
          </div>
          <div className="muscle-heatmap-tooltip-meta">
            <span>
              Weighted: {Math.round(tooltip.content.weighted).toLocaleString()}
            </span>
            <span>
              Raw: {Math.round(tooltip.content.raw).toLocaleString()}
            </span>
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * Group-level ranked list. Simple companion to the heatmap — one row
 * per muscle group with a proportion bar and group display name. Click
 * a row to filter the atomic muscle table to that group.
 */
export function RankedGroupList({
  groupVolumeData,
  selectedGroupId,
  onSelect,
}: {
  groupVolumeData: MuscleGroupVolumeEntry[];
  selectedGroupId?: number | null;
  onSelect?: (groupId: number, groupName: string) => void;
}) {
  const sorted = useMemo(
    () =>
      [...groupVolumeData].sort(
        (a, b) => b.weighted_volume - a.weighted_volume,
      ),
    [groupVolumeData],
  );
  const maxVolume = sorted[0]?.weighted_volume ?? 0;

  if (sorted.length === 0) {
    return (
      <div className="muscle-rank-list-empty">
        No muscle volume yet — log a workout to populate the heatmap.
      </div>
    );
  }

  return (
    <ul className="muscle-rank-list">
      {sorted.map((entry) => {
        const proportion =
          maxVolume > 0 ? entry.weighted_volume / maxVolume : 0;
        const selected = selectedGroupId === entry.muscle_group_id;
        return (
          <li
            key={entry.muscle_group_id}
            className="muscle-rank-row"
            data-selected={selected ? "true" : undefined}
          >
            <button
              type="button"
              className="muscle-rank-button"
              onClick={() =>
                onSelect?.(entry.muscle_group_id, entry.muscle_group_name)
              }
              aria-pressed={selected}
            >
              <div className="muscle-rank-header">
                <span className="muscle-rank-name">
                  {entry.muscle_group_name}
                </span>
                <span className="muscle-rank-value">
                  {Math.round(entry.weighted_volume).toLocaleString()}
                </span>
              </div>
              <div className="muscle-rank-bar">
                <div
                  className="muscle-rank-bar-fill"
                  style={{ width: `${Math.round(proportion * 100)}%` }}
                />
              </div>
            </button>
          </li>
        );
      })}
    </ul>
  );
}
