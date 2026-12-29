"use client";

import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { Coffee, Dumbbell, Play } from "lucide-react";
import { getTodayWorkout, todayLocalDateString } from "@/lib/api/activePrograms";
import { STALE_TIMES } from "@/lib/queryClient";
import type {
  TodayWorkoutCommitEmbed,
  TodayWorkoutResponse,
  UserActiveProgram,
} from "@/lib/types";

/**
 * Build a `/log/new` href that mirrors the `LogWorkoutDialog` flow so the log
 * editor can hydrate from the workout commit. Without `owner` + `slug` the
 * commit fetch is skipped and the editor falls through to ad-hoc — that's the
 * MT-147 regression. We pass every param the editor expects.
 */
function buildStartLogHref(
  workout: TodayWorkoutCommitEmbed | null | undefined,
  activeProgramId: number,
): string {
  if (!workout) return "/log/new";
  const params = new URLSearchParams();
  params.set("workout_commit_id", String(workout.id));
  if (workout.workout_id) {
    params.set("workout_id", String(workout.workout_id));
  }
  if (workout.workout_creator?.username) {
    params.set("owner", workout.workout_creator.username);
  }
  if (workout.workout_slug) {
    params.set("slug", workout.workout_slug);
  }
  params.set("active_program_id", String(activeProgramId));
  return `/log/new?${params.toString()}`;
}

/**
 * Shows today's prescribed workout(s) for a single `UserActiveProgram`, with
 * modifiers already applied by the backend (`WorkoutModifierService::apply`).
 *
 * If the program has no scheduled day for today (completed + not repeating),
 * renders a muted "Program complete" line. If the day is a rest day, renders
 * a rest badge. Otherwise renders one row per prescribed workout with a
 * "Start Logging" accent button that links to `/log/new` with the workout
 * commit pre-selected via the `?workout_commit_id=` query param (Phase 17
 * reads the param).
 *
 * Calls `GET /active-programs/{id}/today` directly — each card owns its own
 * fetch so the parent (`/schedule`) can render multiple side-by-side without
 * a waterfall. React Query de-dupes the key so the same call from multiple
 * mount points hits the network once.
 */
export function TodayWorkoutCard({
  activeProgram,
}: {
  activeProgram: UserActiveProgram;
}) {
  const programName =
    activeProgram.program_commit?.program_name ?? "Program";

  const localDate = todayLocalDateString();
  const query = useQuery({
    queryKey: ["active-program", activeProgram.id, "today", localDate],
    queryFn: () =>
      getTodayWorkout(activeProgram.id, localDate).then((res) => res.data),
    staleTime: STALE_TIMES.library,
  });

  return (
    <article
      className="today-workout-card"
      aria-labelledby={`today-workout-card-title-${activeProgram.id}`}
    >
      <header className="today-workout-card-header">
        <h3
          id={`today-workout-card-title-${activeProgram.id}`}
          className="today-workout-card-title"
        >
          {programName}
        </h3>
        {activeProgram.total_days > 0 &&
        activeProgram.current_day_index !== null ? (
          <span className="today-workout-card-day">
            Day {activeProgram.current_day_index + 1} of{" "}
            {activeProgram.total_days}
          </span>
        ) : null}
      </header>

      {query.isLoading ? (
        <p className="today-workout-card-loading" role="status">
          Loading today&apos;s workout...
        </p>
      ) : query.isError ? (
        <p className="today-workout-card-error" role="alert">
          Couldn&apos;t load today&apos;s workout.
        </p>
      ) : query.data ? (
        <TodayWorkoutBody data={query.data} activeProgramId={activeProgram.id} />
      ) : null}
    </article>
  );
}

function TodayWorkoutBody({
  data,
  activeProgramId,
}: {
  data: TodayWorkoutResponse;
  activeProgramId: number;
}) {
  // Program has ended and is not repeating — no day for today.
  if (data.day_index === null) {
    return (
      <div className="today-workout-card-empty">
        <p>{data.message}</p>
      </div>
    );
  }

  if (data.is_rest_day) {
    return (
      <div className="today-workout-card-rest">
        <Coffee size={18} aria-hidden="true" />
        <p>Rest day. Take it easy.</p>
      </div>
    );
  }

  if (data.items.length === 0) {
    return (
      <p className="today-workout-card-empty">
        No workouts prescribed for today.
      </p>
    );
  }

  return (
    <ul className="today-workout-card-items">
      {data.items.map((item) => {
        const workout = item.workout_commit;
        const workoutName = workout?.workout_name ?? "Workout";
        const blockCount = workout?.blocks?.length ?? 0;
        const ownerUsername = workout?.workout_creator?.username;
        const workoutSlug = workout?.workout_slug;
        const commitHash = workout?.hash;
        const detailUrl =
          ownerUsername && workoutSlug && commitHash
            ? `/users/${encodeURIComponent(ownerUsername)}/workouts/${encodeURIComponent(workoutSlug)}?commit=${commitHash}`
            : null;
        const meta = (
          <div className="today-workout-card-item-meta">
            <Dumbbell
              size={14}
              aria-hidden="true"
              className="today-workout-card-item-icon"
            />
            <div className="today-workout-card-item-text">
              <p className="today-workout-card-item-name">{workoutName}</p>
              <p className="today-workout-card-item-sub">
                {blockCount} {blockCount === 1 ? "block" : "blocks"}
              </p>
            </div>
          </div>
        );
        return (
          <li key={item.uuid} className="today-workout-card-item">
            {detailUrl ? (
              <Link
                href={detailUrl}
                className="today-workout-card-item-link"
                aria-label={`View ${workoutName}`}
              >
                {meta}
              </Link>
            ) : (
              meta
            )}
            <Link
              href={buildStartLogHref(workout, activeProgramId)}
              className="btn-primary today-workout-card-start"
            >
              <Play size={12} aria-hidden="true" /> Start Logging
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
