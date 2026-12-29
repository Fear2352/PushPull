"use client";

import { useState } from "react";
import Link from "next/link";
import dynamic from "next/dynamic";
import { useQuery } from "@tanstack/react-query";
import { ArrowRight, ChevronDown } from "lucide-react";
import { getExerciseStats } from "@/lib/api/stats";
import type {
  ExerciseStats,
  ExerciseSummary,
  ExerciseSummaryMuscle,
} from "@/lib/api/stats";
import { useWeightUnit } from "@/lib/hooks/useWeightUnit";
import { STALE_TIMES } from "@/lib/queryClient";
import { statsDetailUrl } from "@/lib/urls/repoUrls";

/**
 * Expandable per-exercise stats card for the stats page exercise
 * performance list. Plan items 18.7 – 18.10.
 *
 * Collapsed state shows: name, 1RM display (true or estimated), best
 * set, total volume, muscle tags (capped with "+N more" overflow), and
 * an arrow → exercise detail page. Expanded state lazy-loads
 * `ExerciseStatsCharts` (Recharts) via `next/dynamic` so the chart
 * bundle only ships to users who actually open a card.
 *
 * 1RM display logic (plan 18.8): if `summary.true_1rm !== null` show
 * `"1RM: X"` (exact), otherwise show `"Est. 1RM: X"` from
 * `summary.estimated_1rm.estimated_1rm` (Epley). Both weights are kg at
 * the API boundary — `useWeightUnit` handles display conversion.
 *
 * Best set (plan 18.9): `summary.best_set` is already computed by the
 * backend with the "heaviest weight wins, then most reps at that
 * weight" rule.
 *
 * Soft-deleted exercises (plan 18.12): when `summary.exercise.deleted_at`
 * is populated, the name renders in muted text with a "[deleted]" suffix
 * and the arrow link + external chevron are hidden — the historical
 * stats still display so the user can see their past work.
 */

const ExerciseStatsCharts = dynamic(
  () => import("./ExerciseStatsCharts").then((mod) => mod.ExerciseStatsCharts),
  {
    ssr: false,
    loading: () => (
      <div className="exercise-stats-charts-loading">Loading charts…</div>
    ),
  },
);

const MAX_VISIBLE_MUSCLES = 4;

/** Sort muscles by engagement category so primary shows first. */
const CATEGORY_WEIGHT: Record<string, number> = {
  primary: 0,
  secondary: 1,
  stabilizer: 2,
};

function sortMusclesByCategory(
  muscles: ExerciseSummaryMuscle[],
): ExerciseSummaryMuscle[] {
  return [...muscles].sort((a, b) => {
    const aWeight = CATEGORY_WEIGHT[a.category_name] ?? 99;
    const bWeight = CATEGORY_WEIGHT[b.category_name] ?? 99;
    if (aWeight !== bWeight) return aWeight - bWeight;
    return a.muscle_name.localeCompare(b.muscle_name);
  });
}

export interface ExerciseStatsCardProps {
  summary: ExerciseSummary;
  dateFrom?: string;
  dateTo?: string;
}

export function ExerciseStatsCard({
  summary,
  dateFrom,
  dateTo,
}: ExerciseStatsCardProps) {
  const [expanded, setExpanded] = useState(false);
  const { formatWeight } = useWeightUnit();

  const isDeleted = summary.exercise.deleted_at !== null;
  const sortedMuscles = sortMusclesByCategory(summary.exercise.muscles);
  const visibleMuscles = sortedMuscles.slice(0, MAX_VISIBLE_MUSCLES);
  const overflowCount = sortedMuscles.length - visibleMuscles.length;

  // 1RM display: prefer the true 1RM (exact single-rep set) if present,
  // otherwise fall back to the Epley estimate.
  const oneRmLabel = summary.true_1rm
    ? `1RM: ${formatWeight(summary.true_1rm.weight)}`
    : `Est. 1RM: ${formatWeight(summary.estimated_1rm.estimated_1rm)}`;

  const bestSetLabel = `${formatWeight(summary.best_set.weight)} × ${
    summary.best_set.reps
  }`;

  const detailHref = statsDetailUrl(summary.exercise.creator.username, summary.exercise.slug);

  return (
    <article className="exercise-stats-card" data-expanded={expanded}>
      <button
        type="button"
        className="exercise-stats-card-summary"
        onClick={() => setExpanded((prev) => !prev)}
        aria-expanded={expanded}
        aria-controls={`exercise-stats-${summary.exercise.id}-detail`}
      >
        <div className="exercise-stats-card-head">
          <span
            className="exercise-stats-card-name"
            data-deleted={isDeleted ? "true" : undefined}
          >
            {summary.exercise.name}
            {isDeleted && (
              <span className="exercise-stats-card-deleted"> [deleted]</span>
            )}
          </span>
          <ChevronDown
            className="exercise-stats-card-chevron"
            size={18}
            aria-hidden="true"
          />
        </div>
        <dl className="exercise-stats-card-metrics">
          <div className="exercise-stats-card-metric">
            <dt>{summary.true_1rm ? "1RM" : "Est. 1RM"}</dt>
            <dd>
              {summary.true_1rm
                ? formatWeight(summary.true_1rm.weight)
                : formatWeight(summary.estimated_1rm.estimated_1rm)}
            </dd>
          </div>
          <div className="exercise-stats-card-metric">
            <dt>Best set</dt>
            <dd>{bestSetLabel}</dd>
          </div>
          <div className="exercise-stats-card-metric">
            <dt>Volume</dt>
            <dd>
              {Math.round(summary.total_volume).toLocaleString()}{" "}
              <span className="exercise-stats-card-metric-sub">
                ({summary.total_sets} sets)
              </span>
            </dd>
          </div>
        </dl>
        <div className="exercise-stats-card-muscles">
          {visibleMuscles.map((muscle) => (
            <span
              key={`${muscle.muscle_id}-${muscle.category_id}`}
              className="exercise-stats-card-muscle-tag"
              data-category={muscle.category_name}
            >
              {muscle.muscle_name}
            </span>
          ))}
          {overflowCount > 0 && (
            <span className="exercise-stats-card-muscle-overflow">
              +{overflowCount} more
            </span>
          )}
        </div>
      </button>
      {/* Screen-reader-only hint explains the 1RM fallback. */}
      <span className="visually-hidden">{oneRmLabel}</span>
      {!isDeleted && (
        <Link
          href={detailHref}
          className="exercise-stats-card-detail-link"
          aria-label={`Open ${summary.exercise.name} stats detail page`}
        >
          <ArrowRight size={16} />
        </Link>
      )}
      {/*
       * Detail panel is wrapped in a `grid-template-rows: 0fr / 1fr`
       * container so the open/close animates smoothly instead of
       * snapping (Phase 6.3.2 — closes MT-23). The inner `ExpandedStats`
       * only mounts when expanded so the per-exercise stats fetch
       * doesn't fire on every card.
       */}
      <div
        className="exercise-stats-card-detail-wrap"
        data-expanded={expanded ? "true" : undefined}
        aria-hidden={!expanded}
      >
        <div
          id={`exercise-stats-${summary.exercise.id}-detail`}
          className="exercise-stats-card-detail"
          role="region"
          aria-label={`${summary.exercise.name} expanded stats`}
        >
          {expanded && (
            <ExpandedStats
              ownerUsername={summary.exercise.creator.username}
              exerciseSlug={summary.exercise.slug}
              from={dateFrom}
              to={dateTo}
            />
          )}
        </div>
      </div>
    </article>
  );
}

/**
 * Expanded card body. Fires a second fetch for
 * `/users/{username}/exercises/{slug}/stats` (cached under
 * `["exercise","stats",username,slug,from,to]`) and renders the
 * lazy-loaded chart component. Split into its own component so the
 * query + chart code doesn't run until the user actually clicks to
 * expand a card.
 */
function ExpandedStats({
  ownerUsername,
  exerciseSlug,
  from,
  to,
}: {
  ownerUsername: string;
  exerciseSlug: string;
  from?: string;
  to?: string;
}) {
  const statsQuery = useQuery<ExerciseStats>({
    queryKey: ["exercise", "stats", ownerUsername, exerciseSlug, from ?? null, to ?? null],
    queryFn: async () => {
      const response = await getExerciseStats(ownerUsername, exerciseSlug, { from, to });
      return response.data.data;
    },
    staleTime: STALE_TIMES.library,
    retry: (count, error) => {
      const status = (error as { response?: { status?: number } }).response
        ?.status;
      if (status === 404) return false;
      return count < 1;
    },
  });

  if (statsQuery.isLoading) {
    return (
      <div className="exercise-stats-charts-loading">Loading stats…</div>
    );
  }
  if (statsQuery.isError || !statsQuery.data) {
    return (
      <div className="exercise-stats-charts-error">
        Unable to load stats for this exercise.
      </div>
    );
  }

  return <ExerciseStatsCharts stats={statsQuery.data} />;
}
