"use client";

import { Suspense, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useRouter, useSearchParams } from "next/navigation";
import { PageHeader } from "@/components/ui/PageHeader";
import { EmptyState } from "@/components/assets/EmptyState";
import { Select } from "@/components/ui/select";
import {
  MuscleHeatmap,
  RankedGroupList,
} from "@/components/stats/MuscleHeatmap";
import {
  AtomicMuscleTable,
  type AtomicSort,
} from "@/components/stats/AtomicMuscleTable";
import { ExerciseStatsCard } from "@/components/stats/ExerciseStatsCard";
import {
  DEFAULT_STATS_RANGE,
  computeDateRange,
  parseRangePreset,
  type StatsRangePreset,
} from "@/components/stats/dateRangePresets";
import { StatsRangeSelector } from "@/components/stats/StatsRangeSelector";
import {
  getExerciseSummaries,
  getMuscleVolume,
  type ExerciseSummary,
  type MuscleGroupVolumeEntry,
  type MuscleVolumeEntry,
} from "@/lib/api/stats";
import { STALE_TIMES } from "@/lib/queryClient";

/**
 * /stats — Phase 18.
 *
 * Two stacked sections:
 *   1. Muscle volume heatmap (SVG silhouettes + ranked list) driven by
 *      `GET /stats/muscle-volume?from=&to=`.
 *   2. Exercise performance list (expandable cards) driven by
 *      `GET /stats/exercises?from=&to=` — one row per logged exercise in
 *      the date range, sorted DESC by total_volume. Added in frontend
 *      Audit 25 / backend Audit 26.
 *
 * A single date-range selector at the top (`?range=`) controls both
 * queries. `?range=all` omits the date params and the backend returns
 * all-time data. Presets: Day / Week / Month (default) / Quarter /
 * Year / All.
 *
 * URL state lives in `?range=` only — the search and sort controls on
 * the exercise list are in-memory because they don't affect the fetch
 * shape (everything that changes the query happens via the range
 * selector). Selection state for the muscle heatmap is also purely
 * in-memory — a click highlights a muscle on both the SVG and the
 * ranked list but doesn't deep-link.
 */

type ExerciseSortKey = "volume" | "name" | "1rm" | "recent";

const EXERCISE_SORT_OPTIONS: { id: ExerciseSortKey; label: string }[] = [
  { id: "volume", label: "Total volume" },
  { id: "1rm", label: "1RM" },
  { id: "recent", label: "Recent" },
  { id: "name", label: "Name" },
];

const EXERCISE_SORT_SELECT_OPTIONS = EXERCISE_SORT_OPTIONS.map((opt) => ({
  value: opt.id,
  label: `Sort: ${opt.label}`,
}));

function oneRmValueForSort(summary: ExerciseSummary): number {
  // Use the true 1RM when present, otherwise the estimated. Both are
  // kg at the API boundary so they compare directly.
  return summary.true_1rm?.weight ?? summary.estimated_1rm.estimated_1rm;
}

/** Client component wrapped in Suspense below for `useSearchParams`. */
function StatsClientInner() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const rangeParam = parseRangePreset(searchParams.get("range"));

  // Compute the date range once per render. `computeDateRange` is pure.
  const dateRange = useMemo(() => computeDateRange(rangeParam), [rangeParam]);

  const muscleVolumeQuery = useQuery<{
    muscle_volumes: MuscleVolumeEntry[];
    group_volumes: MuscleGroupVolumeEntry[];
  }>({
    // The muscle-volume endpoint requires both dates, so we can't fire
    // it when the user selects "All". When `dateRange` is null, we
    // fall back to a large all-time window starting at 2020-01-01 so
    // the heatmap still populates for "All".
    queryKey: [
      "stats",
      "muscle-volume",
      dateRange?.from ?? "all",
      dateRange?.to ?? "all",
    ],
    queryFn: async () => {
      const params = dateRange ?? {
        from: "2020-01-01",
        to: new Date().toISOString().slice(0, 10),
      };
      const response = await getMuscleVolume(params);
      return response.data.data;
    },
    staleTime: STALE_TIMES.library,
  });

  const summariesQuery = useQuery<ExerciseSummary[]>({
    queryKey: [
      "stats",
      "exercise-summaries",
      dateRange?.from ?? "all",
      dateRange?.to ?? "all",
    ],
    queryFn: async () => {
      const response = await getExerciseSummaries(dateRange ?? undefined);
      return response.data.data;
    },
    staleTime: STALE_TIMES.library,
  });

  const [selectedGroupId, setSelectedGroupId] = useState<number | null>(
    null,
  );
  const [selectedGroupName, setSelectedGroupName] = useState<string | null>(
    null,
  );
  const [atomicSort, setAtomicSort] = useState<AtomicSort>("volume_desc");
  const [search, setSearch] = useState("");
  const [sortKey, setSortKey] = useState<ExerciseSortKey>("volume");

  const handleRangeChange = (next: StatsRangePreset) => {
    const params = new URLSearchParams(searchParams.toString());
    if (next === DEFAULT_STATS_RANGE) {
      params.delete("range");
    } else {
      params.set("range", next);
    }
    const query = params.toString();
    router.replace(query ? `/stats?${query}` : "/stats");
  };

  const handleGroupClick = (groupId: number, groupName: string) => {
    setSelectedGroupId((prev) => (prev === groupId ? null : groupId));
    setSelectedGroupName((prev) => (prev === groupName ? null : groupName));
  };

  const handleClearGroupFilter = () => {
    setSelectedGroupId(null);
    setSelectedGroupName(null);
  };

  const filteredSortedSummaries = useMemo(() => {
    const summaries = summariesQuery.data ?? [];
    const needle = search.trim().toLowerCase();
    const filtered = needle
      ? summaries.filter((s) =>
          s.exercise.name.toLowerCase().includes(needle),
        )
      : summaries;
    const sorted = [...filtered];
    switch (sortKey) {
      case "volume":
        sorted.sort((a, b) => b.total_volume - a.total_volume);
        break;
      case "1rm":
        sorted.sort((a, b) => oneRmValueForSort(b) - oneRmValueForSort(a));
        break;
      case "recent":
        sorted.sort((a, b) =>
          b.last_logged_at.localeCompare(a.last_logged_at),
        );
        break;
      case "name":
        sorted.sort((a, b) => a.exercise.name.localeCompare(b.exercise.name));
        break;
    }
    return sorted;
  }, [summariesQuery.data, search, sortKey]);

  return (
    <div className="app-page stats-page">
      <PageHeader
        title="Stats"
        description="Muscle volume heatmap and per-exercise performance."
      />

      <StatsRangeSelector
        value={rangeParam}
        onValueChange={handleRangeChange}
      />



      <section className="stats-heatmap-section">
        <div className="stats-heatmap-grid">
          <div className="stats-heatmap-viz">
            {muscleVolumeQuery.isLoading ? (
              <div className="stats-section-loading">
                Loading muscle volume…
              </div>
            ) : muscleVolumeQuery.isError ? (
              <div className="stats-section-error">
                Failed to load muscle volume.
              </div>
            ) : (
              <MuscleHeatmap
                groupVolumeData={muscleVolumeQuery.data?.group_volumes ?? []}
                selectedGroupId={selectedGroupId}
                onGroupClick={handleGroupClick}
              />
            )}
          </div>
          <div className="stats-heatmap-list">
            <RankedGroupList
              groupVolumeData={muscleVolumeQuery.data?.group_volumes ?? []}
              selectedGroupId={selectedGroupId}
              onSelect={handleGroupClick}
            />
          </div>
        </div>
      </section>

      <section className="stats-atomic-section">
        <AtomicMuscleTable
          muscleVolumeData={muscleVolumeQuery.data?.muscle_volumes ?? []}
          sort={atomicSort}
          onSortChange={setAtomicSort}
          filterGroupId={selectedGroupId}
          filterGroupName={selectedGroupName}
          onGroupFilter={handleGroupClick}
          onClearGroupFilter={handleClearGroupFilter}
        />
      </section>

      <section className="stats-exercise-section">
        <header className="stats-exercise-header">
          <h2 className="stats-exercise-title">Exercise performance</h2>
          <input
            type="search"
            className="form-input stats-exercise-search"
            placeholder="Search exercises…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            aria-label="Search exercises"
          />
          <Select<ExerciseSortKey>
            options={EXERCISE_SORT_SELECT_OPTIONS}
            value={sortKey}
            onValueChange={setSortKey}
            aria-label="Sort exercises"
            className="stats-exercise-sort"
          />
        </header>
        {summariesQuery.isLoading ? (
          <div className="stats-section-loading">
            Loading exercise stats…
          </div>
        ) : summariesQuery.isError ? (
          <div className="stats-section-error">
            Failed to load exercise stats.
          </div>
        ) : filteredSortedSummaries.length === 0 ? (
          <EmptyState
            title="No logged exercises in this range"
            message="Log a workout to see per-exercise stats."
          />
        ) : (
          <ul className="stats-exercise-list">
            {filteredSortedSummaries.map((summary) => (
              <li key={summary.exercise.id}>
                <ExerciseStatsCard
                  summary={summary}
                  dateFrom={dateRange?.from}
                  dateTo={dateRange?.to}
                />
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

export default function StatsClient() {
  return (
    <Suspense
      fallback={
        <div className="app-page stats-page">
          <div className="stats-section-loading">Loading stats…</div>
        </div>
      }
    >
      <StatsClientInner />
    </Suspense>
  );
}
