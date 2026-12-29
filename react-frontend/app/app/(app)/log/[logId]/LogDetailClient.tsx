"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import axios from "axios";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  Download,
  LineChart,
  NotebookPen,
  Trash2,
} from "lucide-react";
import { BackLink } from "@/components/ui/BackLink";
import { PageHeader } from "@/components/ui/PageHeader";
import { EmptyState } from "@/components/assets/EmptyState";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { deleteWorkoutLog, getWorkoutLog } from "@/lib/api/logs";
import { downloadLogExport } from "@/lib/api/exports";
import { extractErrorMessage } from "@/lib/api/apiConfig";
import { useWeightUnit } from "@/lib/hooks/useWeightUnit";
import { STALE_TIMES } from "@/lib/queryClient";
import type { WorkoutExerciseLog, WorkoutLog } from "@/lib/types";
import { useRouter } from "next/navigation";
import { repoUrl } from "@/lib/urls/repoUrls";

/**
 * /log/{logIndex} — workout log detail page.
 *
 * Renders the session view: exercises in logged order, per-exercise set
 * table (reps / weight / RIR) with session metadata at the top (date,
 * RPE, notes, workout commit source link). The "View your stats" header
 * button routes the user to the global `/stats` surface for cross-log
 * analytics.
 *
 * 404 gate: if the backend returns 404 (log doesn't exist OR isn't the
 * current user's), render a focused empty state instead of a generic
 * error. Delete on the log uses ConfirmDialog → `DELETE /workout-logs/{id}`
 * with the submit-guard triple.
 *
 * Phase 56 (MT-148 + MT-149): the placeholder per-log Stats tab + its
 * "Phase 18" copy were dropped — the user-visible internal phase
 * reference shouldn't ship and the per-log breakdown is better delivered
 * by the global `/stats` page already linked in the header. The
 * "Back to log" link was also moved from the bottom of the page to
 * directly above `<PageHeader>`, matching the MT-81 / Phase 25 pattern
 * that this surface had missed.
 */
export default function LogDetailClient({ logIndex }: { logIndex: number }) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [exporting, setExporting] = useState(false);
  // MT-151: once the delete succeeds we disable the detail query so the
  // active observer cannot trigger a refetch after `removeQueries` clears
  // the cache. Without this guard, React Query sees an active subscriber
  // with no cached data and fires a fresh `GET /workout-logs/{id}` →
  // 404 in the console (the resource is gone).
  const [isDeleted, setIsDeleted] = useState(false);

  const query = useQuery({
    queryKey: ["workout-log", logIndex],
    queryFn: () => getWorkoutLog(logIndex).then((res) => res.data.data),
    enabled: !isDeleted,
    staleTime: STALE_TIMES.library,
    retry: (failureCount, error) => {
      if (axios.isAxiosError(error) && error.response?.status === 404) {
        return false;
      }
      return failureCount < 1;
    },
  });

  const deleteMutation = useMutation({
    mutationFn: () => deleteWorkoutLog(logIndex),
    onSuccess: () => {
      setIsDeleted(true);
      queryClient.removeQueries({ queryKey: ["workout-log", logIndex] });
      queryClient.invalidateQueries({ queryKey: ["workout-logs"] });
      toast.success("Workout log deleted");
      router.push("/log");
    },
  });

  if (query.isLoading) {
    return (
      <section className="app-page log-detail-page">
        <BackLink href="/log" label="log" />
        <div className="library-loading" role="status" aria-busy="true">
          Loading log...
        </div>
      </section>
    );
  }

  if (query.isError) {
    const status = axios.isAxiosError(query.error)
      ? query.error.response?.status
      : null;
    return (
      <section className="app-page log-detail-page">
        <BackLink href="/log" label="log" />
        <EmptyState
          title={status === 404 ? "Log not found" : "Couldn't load log"}
          message={
            status === 404
              ? "This workout log doesn't exist or isn't visible to you."
              : "Something went wrong loading this log. Please try again."
          }
          action={{ label: "Back to log", href: "/log" }}
        />
      </section>
    );
  }

  const log = query.data;
  if (!log) return null;

  const handleExport = async () => {
    if (exporting) return;
    setExporting(true);
    try {
      // The backend export endpoint operates on a date range. Export
      // exactly the day this log was performed by using the same date for
      // `from` and `to` (local-day, matching the logs index behaviour).
      const day = toLocalIsoDate(log.performed_at);
      await downloadLogExport({ from: day, to: day });
      toast.success("Export downloaded");
    } catch (error) {
      toast.error(extractErrorMessage(error));
    } finally {
      setExporting(false);
    }
  };

  return (
    <section className="app-page log-detail-page">
      <BackLink href="/log" label="log" />
      <PageHeader
        title={log.workout_commit?.workout_name ?? "Logged Session"}
        subtitle={formatDateTimeHuman(log.performed_at)}
        actions={
          <>
            <Link href="/stats" className="btn-ghost">
              <LineChart size={14} aria-hidden="true" /> View your stats
            </Link>
            <button
              type="button"
              className="btn-ghost"
              onClick={handleExport}
              disabled={exporting}
            >
              <Download size={14} aria-hidden="true" />
              {exporting ? "Exporting..." : "Export"}
            </button>
            <button
              type="button"
              className="btn-ghost"
              onClick={() => setConfirmDelete(true)}
              disabled={deleteMutation.isPending}
            >
              <Trash2 size={14} aria-hidden="true" />
              {deleteMutation.isPending ? "Deleting..." : "Delete"}
            </button>
          </>
        }
      />

      <SessionView log={log} />

      {confirmDelete ? (
        <ConfirmDialog
          title="Delete this workout log?"
          message="This permanently removes the session and every set you logged."
          confirmLabel="Delete"
          cancelLabel="Cancel"
          variant="danger"
          confirmDisabled={deleteMutation.isPending}
          onConfirm={() => {
            if (deleteMutation.isPending) return;
            deleteMutation.mutate();
            setConfirmDelete(false);
          }}
          onCancel={() => setConfirmDelete(false)}
        />
      ) : null}
    </section>
  );
}

// ── Session view ────────────────────────────────────────────────────────

function SessionView({ log }: { log: WorkoutLog }) {
  const { formatWeight } = useWeightUnit();

  const grouped = useMemo(() => groupByExercise(log.exercise_logs ?? []), [
    log.exercise_logs,
  ]);

  return (
    <div className="log-detail-session">
      <MetadataCard log={log} />
      <section aria-labelledby="log-detail-exercises-title">
        <h2
          id="log-detail-exercises-title"
          className="log-detail-section-title"
        >
          <NotebookPen size={16} aria-hidden="true" /> Exercises
        </h2>
        {grouped.length === 0 ? (
          <p className="repo-detail-note">No exercise sets were logged.</p>
        ) : (
          <ul className="log-detail-exercises">
            {grouped.map((group) => (
              <li
                key={`${group.orderIndex}-${group.exerciseId}`}
                className="log-detail-exercise"
              >
                <header className="log-detail-exercise-header">
                  <h3 className="log-detail-exercise-title">
                    {group.exerciseName}
                  </h3>
                </header>
                <div
                  className="log-detail-set-table"
                  role="table"
                  aria-label={`Sets for ${group.exerciseName}`}
                >
                  <div className="log-detail-set-row-head" role="row">
                    <span role="columnheader">Set</span>
                    <span role="columnheader">Reps</span>
                    <span role="columnheader">Weight</span>
                    <span role="columnheader">RIR</span>
                  </div>
                  {group.sets.map((set) => (
                    <div
                      key={set.id}
                      role="row"
                      className="log-detail-set-row"
                    >
                      <span role="cell">{set.set_index + 1}</span>
                      <span role="cell">{set.reps}</span>
                      <span role="cell">{formatWeight(set.weight)}</span>
                      <span role="cell">{set.rir ?? "—"}</span>
                    </div>
                  ))}
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

function MetadataCard({ log }: { log: WorkoutLog }) {
  return (
    <dl className="log-detail-metadata">
      <div>
        <dt>Performed</dt>
        <dd>{formatDateTimeHuman(log.performed_at)}</dd>
      </div>
      {log.workout_commit ? (
        <div>
          <dt>Workout</dt>
          <dd>
            <Link
              href={
                log.workout_commit.workout_slug && log.workout_commit.workout_creator
                  ? `${repoUrl("workouts", log.workout_commit.workout_creator.username, log.workout_commit.workout_slug)}?commit=${log.workout_commit.id}`
                  : `/library?types=workout`
              }
              className="log-detail-link"
            >
              {log.workout_commit.workout_name ?? "Workout"} ·{" "}
              {log.workout_commit.name}
            </Link>
          </dd>
        </div>
      ) : null}
      {log.rpe !== null ? (
        <div>
          <dt>RPE</dt>
          <dd>{log.rpe} / 10</dd>
        </div>
      ) : null}
      {log.notes ? (
        <div className="log-detail-metadata-notes">
          <dt>Notes</dt>
          <dd>{log.notes}</dd>
        </div>
      ) : null}
    </dl>
  );
}

// ── Grouping helper ─────────────────────────────────────────────────────

interface GroupedExerciseSets {
  orderIndex: number;
  exerciseId: number;
  exerciseName: string;
  sets: Array<{
    id: number;
    set_index: number;
    reps: number;
    weight: number;
    rir: number | null;
  }>;
}

/**
 * Groups `exercise_logs` by `(order_index, exercise_id)` so the same
 * exercise repeated at different positions in the workout (e.g. dropdown
 * sets) renders as separate groups. Within a group, sets are sorted by
 * `set_index`.
 */
export function groupByExercise(
  logs: WorkoutExerciseLog[],
): GroupedExerciseSets[] {
  const groups = new Map<string, GroupedExerciseSets>();
  for (const log of logs) {
    const key = `${log.order_index}-${log.exercise_id}`;
    const existing = groups.get(key);
    const set = {
      id: log.id,
      set_index: log.set_index,
      reps: log.reps,
      weight: log.weight,
      rir: log.rir,
    };
    if (existing) {
      existing.sets.push(set);
    } else {
      groups.set(key, {
        orderIndex: log.order_index,
        exerciseId: log.exercise_id,
        exerciseName: log.exercise?.name ?? "Unknown exercise",
        sets: [set],
      });
    }
  }
  const list = Array.from(groups.values());
  list.sort((a, b) => a.orderIndex - b.orderIndex);
  for (const g of list) {
    g.sets.sort((a, b) => a.set_index - b.set_index);
  }
  return list;
}

/**
 * Returns the local-day `Y-m-d` string for an ISO timestamp. Used to
 * derive the export endpoint's `from`/`to` params from a single log's
 * `performed_at`. Local-day matches the backend's logs index behaviour
 * (`WorkoutLogController::index` filters on `performed_at::date` in the
 * server's tz).
 */
export function toLocalIsoDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 10);
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
}

function formatDateTimeHuman(iso: string): string {
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso;
    return d.toLocaleString(undefined, {
      weekday: "short",
      year: "numeric",
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return iso;
  }
}
