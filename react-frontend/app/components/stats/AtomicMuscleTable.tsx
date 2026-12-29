"use client";

import { useMemo } from "react";
import { X } from "lucide-react";
import { Select } from "@/components/ui/select";
import type { MuscleVolumeEntry } from "@/lib/api/stats";

export type AtomicSort = "volume_desc" | "volume_asc" | "alphabetical";

export const ATOMIC_SORT_OPTIONS: { id: AtomicSort; label: string }[] = [
  { id: "volume_desc", label: "Volume ↓" },
  { id: "volume_asc", label: "Volume ↑" },
  { id: "alphabetical", label: "Alphabetical" },
];

const ATOMIC_SORT_SELECT_OPTIONS = ATOMIC_SORT_OPTIONS.map((opt) => ({
  value: opt.id,
  label: `Sort: ${opt.label}`,
}));

/**
 * Atomic muscle table — Feature 04, phase 8.3.
 *
 * Lists every atomic muscle with a logged volume row and a `[Group]`
 * chip badge. User-selectable sort (default volume ↓). Clicking the
 * chip fires `onGroupFilter(groupId, groupName)` so the parent can
 * filter the table to that group; clicking the × on the filter badge
 * clears the filter. The user's chosen sort is preserved across chip
 * clicks because filter state is owned by the parent.
 */
export function AtomicMuscleTable({
  muscleVolumeData,
  sort,
  onSortChange,
  filterGroupId,
  filterGroupName,
  onGroupFilter,
  onClearGroupFilter,
}: {
  muscleVolumeData: MuscleVolumeEntry[];
  sort: AtomicSort;
  onSortChange: (next: AtomicSort) => void;
  filterGroupId?: number | null;
  filterGroupName?: string | null;
  onGroupFilter?: (groupId: number, groupName: string) => void;
  onClearGroupFilter?: () => void;
}) {
  const filtered = useMemo(() => {
    if (filterGroupId == null) return muscleVolumeData;
    return muscleVolumeData.filter(
      (m) => m.muscle_group_id === filterGroupId,
    );
  }, [muscleVolumeData, filterGroupId]);

  const sorted = useMemo(() => {
    const list = [...filtered];
    switch (sort) {
      case "volume_desc":
        list.sort((a, b) => b.weighted_volume - a.weighted_volume);
        break;
      case "volume_asc":
        list.sort((a, b) => a.weighted_volume - b.weighted_volume);
        break;
      case "alphabetical":
        list.sort((a, b) => a.muscle_name.localeCompare(b.muscle_name));
        break;
    }
    return list;
  }, [filtered, sort]);

  const maxVolume = useMemo(
    () => sorted.reduce((max, m) => Math.max(max, m.weighted_volume), 0),
    [sorted],
  );

  return (
    <div className="atomic-muscle-table">
      <header className="atomic-muscle-table-header">
        <h2 className="atomic-muscle-table-title">Atomic muscles</h2>
        <div className="atomic-muscle-table-controls">
          <Select<AtomicSort>
            options={ATOMIC_SORT_SELECT_OPTIONS}
            value={sort}
            onValueChange={onSortChange}
            aria-label="Sort atomic muscles"
          />
          {filterGroupId != null && filterGroupName ? (
            <button
              type="button"
              className="atomic-muscle-table-filter-badge"
              onClick={onClearGroupFilter}
              aria-label={`Clear ${filterGroupName} filter`}
            >
              <span>Filtered to {filterGroupName}</span>
              <X size={12} aria-hidden="true" />
            </button>
          ) : null}
        </div>
      </header>

      {sorted.length === 0 ? (
        <div className="atomic-muscle-table-empty">
          No atomic muscle volume to show.
        </div>
      ) : (
        <ul className="atomic-muscle-rows">
          {sorted.map((m) => {
            const proportion =
              maxVolume > 0 ? m.weighted_volume / maxVolume : 0;
            return (
              <li key={m.muscle_id} className="atomic-muscle-row">
                <div className="atomic-muscle-row-header">
                  <span className="atomic-muscle-row-name">
                    {m.muscle_name}
                  </span>
                  <button
                    type="button"
                    className="atomic-muscle-row-chip"
                    onClick={() =>
                      onGroupFilter?.(m.muscle_group_id, m.muscle_group_name)
                    }
                    aria-label={`Filter to ${m.muscle_group_name} group`}
                  >
                    {m.muscle_group_name}
                  </button>
                  <span className="atomic-muscle-row-value">
                    {Math.round(m.weighted_volume).toLocaleString()}
                  </span>
                </div>
                <div className="atomic-muscle-row-bar">
                  <div
                    className="atomic-muscle-row-bar-fill"
                    style={{ width: `${Math.round(proportion * 100)}%` }}
                  />
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
