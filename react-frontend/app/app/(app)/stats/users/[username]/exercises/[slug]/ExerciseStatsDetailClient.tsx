"use client";

import { useQuery } from "@tanstack/react-query";
import { BackLink } from "@/components/ui/BackLink";
import { PageHeader } from "@/components/ui/PageHeader";
import { EmptyState } from "@/components/assets/EmptyState";
import { ExerciseStatsCharts } from "@/components/stats/ExerciseStatsCharts";
import { getExercise } from "@/lib/api/exercises";
import { getExerciseStats } from "@/lib/api/stats";
import type { Exercise } from "@/lib/types";
import type { ExerciseStats } from "@/lib/api/stats";
import { STALE_TIMES } from "@/lib/queryClient";

/**
 * /stats/users/[username]/exercises/[slug] client body. Full per-exercise
 * stats detail page. Unlike the stats page card where Recharts is only
 * loaded when a card is expanded, this page always shows the charts
 * immediately (the user explicitly navigated here), so we import
 * `ExerciseStatsCharts` directly.
 *
 * The page combines a lightweight exercise lookup
 * (`GET /users/{username}/exercises/{slug}`) for the header (name,
 * description, muscles) with the full stats fetch
 * (`GET /users/{username}/exercises/{slug}/stats`). 404 on either query
 * renders a focused EmptyState with a back link.
 */

export default function ExerciseStatsDetailClient({
  username,
  slug,
}: {
  username: string;
  slug: string;
}) {
  const exerciseQuery = useQuery<Exercise>({
    queryKey: ["exercise", username, slug],
    queryFn: async () => {
      const response = await getExercise(username, slug);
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

  const statsQuery = useQuery<ExerciseStats>({
    queryKey: ["exercise", "stats", username, slug, "all-time"],
    queryFn: async () => {
      const response = await getExerciseStats(username, slug);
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

  if (exerciseQuery.isLoading || statsQuery.isLoading) {
    return (
      <div className="stats-detail-page">
        <div className="stats-section-loading">Loading stats…</div>
      </div>
    );
  }

  if (exerciseQuery.isError || !exerciseQuery.data) {
    return (
      <div className="stats-detail-page">
        <BackLink href="/stats" label="stats" />
        <EmptyState
          title="Exercise not found"
          message="This exercise may have been deleted or made private."
        />
      </div>
    );
  }

  if (statsQuery.isError || !statsQuery.data) {
    return (
      <div className="stats-detail-page">
        <BackLink href="/stats" label="stats" />
        <EmptyState
          title="Stats unavailable"
          message="We couldn't load stats for this exercise."
        />
      </div>
    );
  }

  const exercise = exerciseQuery.data;

  return (
    <div className="stats-detail-page">
      <BackLink href="/stats" label="stats" />
      <PageHeader
        title={exercise.name}
        description={exercise.description || "Per-exercise performance history."}
      />
      {exercise.muscles && exercise.muscles.length > 0 && (
        <div className="stats-detail-muscle-tags">
          {exercise.muscles.map((muscle) => (
            <span
              key={`${muscle.muscle_id}-${muscle.category_id}`}
              className="exercise-stats-card-muscle-tag"
              data-category={muscle.category_name}
            >
              {muscle.muscle_name}
            </span>
          ))}
        </div>
      )}
      <div className="stats-detail-charts">
        <ExerciseStatsCharts stats={statsQuery.data} />
      </div>
    </div>
  );
}
