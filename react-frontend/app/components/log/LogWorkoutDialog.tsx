"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { X, Calendar, Dumbbell } from "lucide-react";
import { UnifiedFilterPanel } from "@/components/filters/UnifiedFilterPanel";
import {
  getActivePrograms,
  getTodayWorkout,
  todayLocalDateString,
} from "@/lib/api/activePrograms";
import { getWorkoutCommits } from "@/lib/api/workouts";
import { useWorkoutPickerFilters } from "@/lib/hooks/useLibraryPickerFilters";
import { STALE_TIMES } from "@/lib/queryClient";
import type {
  TodayWorkoutResponse,
  UserActiveProgram,
  Workout,
  WorkoutCommitListItem,
} from "@/lib/types";

/**
 * Modal for kicking off a new logging session.
 *
 * Two stacked sections:
 *   1. **Today's Workouts** — one row per currently-active program whose
 *      `/today` endpoint returns a scheduled (non-rest) day. Each row
 *      offers a "Log this" button that navigates to
 *      `/log/new?workout_id=Y&workout_commit_id=X&active_program_id=Z`.
 *   2. **Choose from Library** — two-step picker (workout → commit).
 *      Debounced search against `GET /workouts?in_library=true&search=`,
 *      then `GET /workouts/{id}/commits` to pick a specific commit. On
 *      pick, navigate to `/log/new?workout_id=Y&workout_commit_id=X`.
 *
 * The dialog is entirely navigation — it never POSTs itself. The actual
 * log session is created on the /log/new page via
 * `createWorkoutLog`. This keeps the modal lightweight and testable.
 *
 * Portal-rendered, body-scroll locked, Escape / backdrop close. Follows
 * the same primitives as the other dialogs in this codebase.
 */
export function LogWorkoutDialog({
  isOpen,
  onCancel,
}: {
  isOpen: boolean;
  onCancel: () => void;
}) {
  const router = useRouter();
  const [wasOpen, setWasOpen] = useState(isOpen);
  const [selectedWorkout, setSelectedWorkout] = useState<Workout | null>(null);

  // React 19 "set state during render" reset-on-open sentinel. The
  // picker's filter state is owned by the hook and lives for the
  // lifetime of this dialog instance; we reset `selectedWorkout` on
  // every open so the step-1 picker is shown.
  if (isOpen !== wasOpen) {
    setWasOpen(isOpen);
    if (isOpen) {
      setSelectedWorkout(null);
    }
  }

  const dialogRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!isOpen) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onCancel();
    };
    document.addEventListener("keydown", handleKey);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", handleKey);
      document.body.style.overflow = previousOverflow;
    };
  }, [isOpen, onCancel]);

  // ── Queries ──────────────────────────────────────────────────────
  const activeProgramsQuery = useQuery({
    queryKey: ["active-programs", "list"],
    queryFn: () =>
      getActivePrograms({ page: 1, per_page: 100 }).then((res) => res.data),
    staleTime: STALE_TIMES.library,
    enabled: isOpen,
  });

  // Full library-mirror workout picker. Source pill swaps the endpoint
  // between the authed `/library` feed and the public `/discover` feed;
  // picking a cross-owner workout auto-forks on the subsequent log
  // write via `WorkoutLogController::autoForkLogRefs` (Phase H.4
  // backend slice).
  const {
    panelProps: pickerPanelProps,
    query: workoutsQuery,
    source: pickerSource,
    debouncedSearch: pickerDebouncedSearch,
  } = useWorkoutPickerFilters({
    ariaLabel: "Log workout picker filters",
    enabled: isOpen && selectedWorkout === null,
  });

  const commitsQuery = useQuery({
    queryKey: [
      "workout",
      selectedWorkout?.creator.username ?? "",
      selectedWorkout?.slug ?? "",
      "commits",
    ],
    queryFn: () =>
      getWorkoutCommits(
        selectedWorkout!.creator.username,
        selectedWorkout!.slug,
        { per_page: 20 },
      ).then((res) => res.data),
    staleTime: STALE_TIMES.commits,
    enabled: isOpen && selectedWorkout !== null,
  });

  const handleLogTodayItem = (
    activeProgramId: number,
    workoutId: number,
    workoutCommitId: number,
    ownerUsername: string,
    workoutSlug: string,
  ) => {
    router.push(
      `/log/new?workout_id=${workoutId}&workout_commit_id=${workoutCommitId}&active_program_id=${activeProgramId}&owner=${encodeURIComponent(ownerUsername)}&slug=${encodeURIComponent(workoutSlug)}`,
    );
    onCancel();
  };

  const handleLogLibrary = (
    workoutId: number,
    workoutCommitId: number,
    ownerUsername: string,
    workoutSlug: string,
  ) => {
    router.push(
      `/log/new?workout_id=${workoutId}&workout_commit_id=${workoutCommitId}&owner=${encodeURIComponent(ownerUsername)}&slug=${encodeURIComponent(workoutSlug)}`,
    );
    onCancel();
  };

  if (!isOpen || typeof document === "undefined") return null;

  return createPortal(
    <div
      className="dialog-backdrop"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget) onCancel();
      }}
    >
      <div
        ref={dialogRef}
        className="dialog-panel log-workout-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="log-workout-dialog-title"
      >
        <header className="dialog-header">
          <h2 id="log-workout-dialog-title" className="dialog-title">
            Log Workout
          </h2>
          <button
            type="button"
            className="dialog-close"
            aria-label="Close"
            onClick={onCancel}
          >
            <X size={16} aria-hidden="true" />
          </button>
        </header>

        <div className="dialog-body">
          {/* Section 1 — Today's Workouts */}
          <section
            className="log-workout-section"
            aria-labelledby="log-workout-today-title"
          >
            <h3
              id="log-workout-today-title"
              className="log-workout-section-title"
            >
              <Calendar size={14} aria-hidden="true" /> Today&apos;s Workouts
            </h3>
            {activeProgramsQuery.isLoading ? (
              <p className="log-workout-section-note">Loading…</p>
            ) : activeProgramsQuery.data &&
              activeProgramsQuery.data.data.length > 0 ? (
              <ul className="log-workout-today-list">
                {activeProgramsQuery.data.data.map((ap) => (
                  <TodayRow
                    key={ap.id}
                    activeProgram={ap}
                    onLog={handleLogTodayItem}
                  />
                ))}
              </ul>
            ) : (
              <p className="log-workout-section-note">
                No active programs. Activate one from{" "}
                <a href="/active-programs" className="log-workout-link">
                  Active Programs
                </a>{" "}
                to see today&apos;s scheduled workouts here.
              </p>
            )}
          </section>

          {/* Section 2 — Choose from Library */}
          <section
            className="log-workout-section"
            aria-labelledby="log-workout-library-title"
          >
            <h3
              id="log-workout-library-title"
              className="log-workout-section-title"
            >
              <Dumbbell size={14} aria-hidden="true" /> Choose from Library
            </h3>
            {selectedWorkout === null ? (
              <div className="unified-filter-picker-shell">
                <UnifiedFilterPanel {...pickerPanelProps} />
                <div
                  className="unified-filter-picker-results"
                  data-source={pickerSource}
                >
                  {workoutsQuery.isLoading ? (
                    <p className="log-workout-section-note">Loading…</p>
                  ) : workoutsQuery.isError ? (
                    <p className="log-workout-section-note" role="alert">
                      Couldn&apos;t load workouts.
                    </p>
                  ) : (workoutsQuery.data?.length ?? 0) > 0 ? (
                    <ul className="log-workout-library-list">
                      {workoutsQuery.data!.map((w) => (
                        <li key={w.id}>
                          <button
                            type="button"
                            className="log-workout-library-row"
                            onClick={() => setSelectedWorkout(w)}
                          >
                            <span className="log-workout-library-name">
                              {w.name}
                            </span>
                            {w.latest_commit ? (
                              <span className="log-workout-library-meta">
                                {w.latest_commit.hash.slice(0, 7)}
                              </span>
                            ) : null}
                          </button>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="log-workout-section-note">
                      {workoutPickerEmptyStatePrompt(
                        pickerSource,
                        pickerDebouncedSearch,
                      )}
                    </p>
                  )}
                </div>
              </div>
            ) : (
              <CommitPicker
                workout={selectedWorkout}
                commits={commitsQuery.data?.data ?? []}
                isLoading={commitsQuery.isLoading}
                onBack={() => setSelectedWorkout(null)}
                onPick={(commit) =>
                  handleLogLibrary(
                    selectedWorkout.id,
                    commit.id,
                    selectedWorkout.creator.username,
                    selectedWorkout.slug,
                  )
                }
              />
            )}
          </section>
        </div>
      </div>
    </div>,
    document.body,
  );
}

function TodayRow({
  activeProgram,
  onLog,
}: {
  activeProgram: UserActiveProgram;
  onLog: (
    activeProgramId: number,
    workoutId: number,
    workoutCommitId: number,
    ownerUsername: string,
    workoutSlug: string,
  ) => void;
}) {
  const localDate = todayLocalDateString();
  const todayQuery = useQuery({
    queryKey: ["active-program", activeProgram.id, "today", localDate],
    queryFn: () =>
      getTodayWorkout(activeProgram.id, localDate).then((res) => res.data),
    staleTime: STALE_TIMES.library,
  });

  if (todayQuery.isLoading) {
    return (
      <li className="log-workout-today-row">
        <span className="log-workout-today-name">
          {activeProgram.program_commit?.program_name ?? "Program"}
        </span>
        <span className="log-workout-today-meta">Loading…</span>
      </li>
    );
  }

  const resp: TodayWorkoutResponse | undefined = todayQuery.data;
  if (!resp || resp.day_index === null) {
    return (
      <li className="log-workout-today-row">
        <span className="log-workout-today-name">
          {activeProgram.program_commit?.program_name ?? "Program"}
        </span>
        <span className="log-workout-today-meta">No workout today</span>
      </li>
    );
  }
  if (resp.is_rest_day) {
    return (
      <li className="log-workout-today-row">
        <span className="log-workout-today-name">
          {activeProgram.program_commit?.program_name ?? "Program"}
        </span>
        <span className="log-workout-today-meta">Rest day</span>
      </li>
    );
  }

  const renderableItems = resp.items.filter(
    (item): item is typeof item & {
      workout_commit: NonNullable<typeof item.workout_commit>;
    } => item.workout_commit !== null,
  );
  if (renderableItems.length === 0) {
    return (
      <li className="log-workout-today-row">
        <span className="log-workout-today-name">
          {activeProgram.program_commit?.program_name ?? "Program"}
        </span>
        <span className="log-workout-today-meta">Nothing scheduled</span>
      </li>
    );
  }
  return (
    <>
      {renderableItems.map((item, idx) => (
        <li
          key={`${activeProgram.id}-${idx}`}
          className="log-workout-today-row"
        >
          <span className="log-workout-today-name">
            {item.workout_commit.workout_name ?? "Workout"}
          </span>
          <span className="log-workout-today-meta">
            {activeProgram.program_commit?.program_name}
          </span>
          <button
            type="button"
            className="btn-primary log-workout-today-action"
            onClick={() =>
              onLog(
                activeProgram.id,
                item.workout_commit.workout_id,
                item.workout_commit.id,
                // MT-189: read owner + slug off the today payload's
                // workout_commit embed (already wired in
                // ActiveProgramController::today + TodayWorkoutCommitEmbedSchema).
                // The `?? ""` fallbacks defer to NewLogClient's `isPresent`
                // guard if the backend ever drops a field — empty strings
                // route the user to an ad-hoc session instead of crashing
                // on a malformed `/users//workouts//...` URL.
                item.workout_commit.workout_creator?.username ?? "",
                item.workout_commit.workout_slug ?? "",
              )
            }
          >
            Log this
          </button>
        </li>
      ))}
    </>
  );
}

function CommitPicker({
  workout,
  commits,
  isLoading,
  onBack,
  onPick,
}: {
  workout: Workout;
  commits: WorkoutCommitListItem[];
  isLoading: boolean;
  onBack: () => void;
  onPick: (commit: WorkoutCommitListItem) => void;
}) {
  return (
    <div className="log-workout-commit-picker">
      <header className="log-workout-commit-header">
        <button
          type="button"
          className="btn-secondary log-workout-back"
          onClick={onBack}
        >
          ← Back
        </button>
        <span className="log-workout-commit-workout">{workout.name}</span>
      </header>
      {isLoading ? (
        <p className="log-workout-section-note">Loading commits…</p>
      ) : commits.length === 0 ? (
        <p className="log-workout-section-note">
          This workout has no commits to log.
        </p>
      ) : (
        <ul className="log-workout-commit-list">
          {commits.map((commit) => (
            <li key={commit.id}>
              <button
                type="button"
                className="log-workout-commit-row"
                onClick={() => onPick(commit)}
              >
                <span className="log-workout-commit-name">{commit.name}</span>
                <span className="log-workout-commit-hash">
                  {commit.hash.slice(0, 7)}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function workoutPickerEmptyStatePrompt(
  source: "library" | "hidden" | "public",
  debouncedSearch: string,
): string {
  if (debouncedSearch.length > 0) {
    return `No workouts match "${debouncedSearch}".`;
  }
  if (source === "public") return "No public workouts yet.";
  if (source === "hidden") return "No hidden workouts.";
  return "No workouts in your library yet.";
}
