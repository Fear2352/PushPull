"use client";

import { Suspense, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import axios from "axios";
import { useMutation, useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { Save, Trash2 } from "lucide-react";
import { BackLink } from "@/components/ui/BackLink";
import { PageHeader } from "@/components/ui/PageHeader";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { DraftIndicator } from "@/components/workspace/DraftIndicator";
import { SetLogger } from "@/components/log/SetLogger";
import {
  addSet,
  buildLogSubmission,
  countFilledSets,
  createLogSession,
  logDraftKey,
  removeSet,
  sessionIdFromDraftKey,
  updateSet,
  type LogSessionExercise,
  type LogSessionState,
  type LogSet,
} from "@/components/log/session";
import { createWorkoutLog } from "@/lib/api/logs";
import { getWorkoutCommit } from "@/lib/api/workouts";
import { newIdempotencyKey } from "@/lib/api/apiConfig";
import { useLocalDraft } from "@/lib/hooks/useLocalDraft";
import { DraftType } from "@/lib/idb/types";
import { STALE_TIMES } from "@/lib/queryClient";
import type {
  ApiError,
  ValidationErrors,
  WorkoutLog,
} from "@/lib/types";

/**
 * /log/new — set-by-set logging session.
 *
 * URL contract:
 *   /log/new                                  (ad-hoc log, no workout)
 *   /log/new?workout_id=Y&workout_commit_id=X (from a workout commit)
 *   /log/new?workout_id=Y&workout_commit_id=X&active_program_id=Z
 *   /log/new?session={sessionId}              (resume an IDB draft)
 *
 * The session id is timestamp-based (from `Date.now()`) and captures a
 * single logging session. Each draft lives at key
 * `workout-log:new:{sessionId}` so multiple concurrent sessions are
 * supported — the user can start one log on Monday, come back on
 * Tuesday to another, and finish Monday's on Wednesday.
 *
 * IDB draft lifecycle (architecture doc → IndexedDB Local Persistence):
 *   - Key:   `workout-log:new:{sessionId}`
 *   - Type:  DraftType.WorkoutLog
 *   - Data:  the full `LogSessionState` (denormalised — no re-fetch on
 *            restore)
 *   - Saves: debounced 500ms on every set entry / field edit
 *   - Restores: on mount if `?session=` matches an existing draft
 *   - Clears: on successful `POST /workout-logs`
 *   - Discard: explicit button clears IDB and navigates back
 *
 * Save flow (Phase 17.8):
 *   - `createWorkoutLog` is atomic — the full session (metadata +
 *     exercises) is sent in one transaction. The backend inserts the
 *     log + every `workout_exercise_logs` row inside `DB::transaction`.
 *   - Idempotency key generated at the `mutate()` call site via
 *     `newIdempotencyKey()` so React Query retries reuse the same key
 *     (backend caches the response via EnsureIdempotency middleware).
 *   - On success: clear IDB, toast, navigate to `/log/{logId}`.
 *   - On network failure (handled by the global MutationCache retry
 *     toast): the draft stays in IDB so the user can retry.
 */

export default function NewLogClient() {
  return (
    <Suspense fallback={<LoadingShell />}>
      <NewLogClientInner />
    </Suspense>
  );
}

function LoadingShell() {
  return (
    <section className="app-page log-editor-page">
      <div className="library-loading" role="status" aria-busy="true">
        Loading logging session...
      </div>
    </section>
  );
}

function NewLogClientInner() {
  const router = useRouter();
  const searchParams = useSearchParams();

  // ── URL params ───────────────────────────────────────────────────
  const resumeSessionId = searchParams.get("session");
  const workoutIdParam = searchParams.get("workout_id");
  const workoutCommitIdParam = searchParams.get("workout_commit_id");
  const activeProgramIdParam = searchParams.get("active_program_id");
  const ownerParam = searchParams.get("owner");
  const slugParam = searchParams.get("slug");

  const workoutId = numericOrNull(workoutIdParam);
  const workoutCommitId = numericOrNull(workoutCommitIdParam);
  const activeProgramId = numericOrNull(activeProgramIdParam);

  // Resolve the initial session id once per mount. If the URL provides
  // `?session=`, reuse it (resume flow). Otherwise generate a new
  // timestamp-based id (fresh flow). Stable across renders because we
  // capture it in component state.
  const [sessionId] = useState<string>(
    () => resumeSessionId ?? String(Date.now()),
  );

  // Canonical IDB key for this session.
  const draftKey = logDraftKey(sessionId);
  const draft = useLocalDraft<LogSessionState>({
    key: draftKey,
    type: DraftType.WorkoutLog,
  });

  // ── Workout commit fetch (when starting from a workout) ──────────
  // Repo slug rework: getWorkoutCommit now requires (username, slug, commitId).
  // owner + slug are passed via URL params from the LogWorkoutDialog flows
  // (today + library). MT-189 defensive guard: `URLSearchParams.get` returns
  // `""` (not `null`) when a key is present with an empty value, so a strict
  // null-check would let the empty-string slip through and emit a malformed
  // `GET /users//workouts//commits/{id}` 404 — `isPresent` rejects both null
  // AND empty string. When either owner or slug is missing, the fetch is
  // skipped and the session falls through to ad-hoc mode.
  const workoutCommitQuery = useQuery({
    queryKey: ["workout", ownerParam, slugParam, "commit", workoutCommitId],
    queryFn: () =>
      getWorkoutCommit(
        ownerParam as string,
        slugParam as string,
        workoutCommitId as number,
      ).then((res) => res.data.data),
    enabled:
      resumeSessionId === null &&
      isPresent(ownerParam) &&
      isPresent(slugParam) &&
      workoutCommitId !== null,
    staleTime: STALE_TIMES.commits,
    retry: (failureCount, error) => {
      if (axios.isAxiosError(error) && error.response?.status === 404) {
        return false;
      }
      return failureCount < 1;
    },
  });

  // ── Session state ───────────────────────────────────────────────
  const [session, setSession] = useState<LogSessionState | null>(null);
  const [hydrated, setHydrated] = useState(false);
  const [restoredFromDraft, setRestoredFromDraft] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<ValidationErrors>({});
  const [confirmDiscard, setConfirmDiscard] = useState(false);

  // Hydration sentinel (React 19 "hydrate once during render" pattern).
  // Three scenarios:
  //   1. Resume: IDB has a draft with this session id → restore it.
  //   2. Start from workout commit: the commit query resolved → build a
  //      fresh session flattened from the block tree.
  //   3. Ad-hoc: no workout id in URL → fresh empty session.
  if (!hydrated && draft.isLoaded) {
    if (draft.draft && draft.draft.data) {
      setSession(draft.draft.data as LogSessionState);
      setRestoredFromDraft(true);
      setHydrated(true);
    } else if (resumeSessionId && !draft.draft) {
      // ?session= pointed at a draft that doesn't exist (user deleted it,
      // or navigated with a stale link). Fall through to a fresh session.
      setSession(
        createLogSession({
          workoutId: null,
          workoutCommit: null,
          workoutName: null,
          userActiveProgramId: null,
          performedAt: nowIsoDate(),
        }),
      );
      setHydrated(true);
    } else if (
      isPresent(ownerParam) &&
      isPresent(slugParam) &&
      workoutCommitId !== null
    ) {
      if (workoutCommitQuery.isSuccess && workoutCommitQuery.data) {
        const commit = workoutCommitQuery.data;
        setSession(
          createLogSession({
            workoutId,
            workoutCommit: commit,
            // MT-190: WorkoutCommitResource now emits `workout_name`
            // (gated on relationLoaded('workout')). When the field is
            // missing (e.g. a list-style payload reaching this branch in
            // a future call site), fall through to the createLogSession
            // "Untitled workout" placeholder.
            workoutName: commit.workout_name ?? null,
            userActiveProgramId: activeProgramId,
            performedAt: nowIsoDate(),
          }),
        );
        setHydrated(true);
      }
      // If the query is still loading, stay unhydrated — the LoadingShell
      // renders until the commit arrives.
    } else {
      // Ad-hoc
      setSession(
        createLogSession({
          workoutId: null,
          workoutCommit: null,
          workoutName: null,
          userActiveProgramId: activeProgramId,
          performedAt: nowIsoDate(),
        }),
      );
      setHydrated(true);
    }
  }

  // ── Change handlers ─────────────────────────────────────────────
  const commitSession = (next: LogSessionState) => {
    setSession(next);
    draft.saveDraft(next);
  };

  const handleSetChange = (
    exerciseIndex: number,
    setIndex: number,
    patch: Partial<Pick<LogSet, "reps" | "weightKg" | "rir">>,
  ) => {
    if (!session) return;
    commitSession(updateSet(session, exerciseIndex, setIndex, patch));
  };

  const handleAddSet = (exerciseIndex: number) => {
    if (!session) return;
    commitSession(addSet(session, exerciseIndex));
  };

  const handleRemoveSet = (exerciseIndex: number, setIndex: number) => {
    if (!session) return;
    commitSession(removeSet(session, exerciseIndex, setIndex));
  };

  const handleNotesChange = (value: string) => {
    if (!session) return;
    commitSession({ ...session, notes: value });
  };

  const handleRpeChange = (value: number | null) => {
    if (!session) return;
    commitSession({ ...session, rpe: value });
  };

  const handlePerformedAtChange = (value: string) => {
    if (!session) return;
    commitSession({ ...session, performedAt: value });
  };

  // ── Discard ─────────────────────────────────────────────────────
  const handleDiscardDraft = async () => {
    await draft.clearDraft();
    setConfirmDiscard(false);
    toast.success("Draft discarded");
    router.push("/log");
  };

  // ── Save mutation ───────────────────────────────────────────────
  const saveMutation = useMutation({
    mutationFn: (vars: {
      payload: Parameters<typeof createWorkoutLog>[0];
      idempotencyKey: string;
    }) => createWorkoutLog(vars.payload, vars.idempotencyKey),
    onSuccess: async (response) => {
      const log: WorkoutLog = response.data.data;
      await draft.clearDraft();
      toast.success("Workout logged");
      // Per-user URL-facing index (log_user_index.md Phase C). The global
      // `log.id` stays the FK target internally; the URL bar uses the
      // per-user index so it doesn't leak total-system log volume.
      router.push(`/log/${log.user_log_index}`);
    },
    onError: (error) => {
      if (axios.isAxiosError<ApiError>(error) && error.response?.status === 422) {
        setFieldErrors(error.response.data.errors ?? {});
        return;
      }
      // Global MutationCache handles other errors with the retry toast.
    },
  });

  const filledCount = session ? countFilledSets(session) : 0;
  const canSave =
    session !== null &&
    session.exercises.length > 0 &&
    filledCount > 0 &&
    !saveMutation.isPending;

  const handleSave = () => {
    if (!session) return;
    if (saveMutation.isPending) return;
    setFieldErrors({});
    const result = buildLogSubmission(session);
    if (!result.ok) {
      const errors: ValidationErrors = {};
      for (const e of result.errors) {
        if (!errors[e.path]) errors[e.path] = [];
        errors[e.path].push(e.message);
      }
      setFieldErrors(errors);
      toast.error("Please fix the errors below before saving.");
      return;
    }
    saveMutation.mutate({
      payload: {
        workout_commit_id: result.payload.workoutCommitId ?? undefined,
        user_active_program_id:
          result.payload.userActiveProgramId ?? undefined,
        performed_at: result.payload.performedAt,
        notes: result.payload.notes ?? undefined,
        rpe: result.payload.rpe ?? undefined,
        exercises: result.payload.exercises,
      },
      idempotencyKey: newIdempotencyKey(),
    });
  };

  // ── Loading / error gates ───────────────────────────────────────
  if (workoutCommitQuery.isError) {
    const status = axios.isAxiosError(workoutCommitQuery.error)
      ? workoutCommitQuery.error.response?.status
      : null;
    return (
      <section className="app-page log-editor-page">
        <BackLink href="/log" label="log" />
        <PageHeader
          title="Log Workout"
          description={
            status === 404
              ? "That workout commit no longer exists."
              : "We couldn't load the workout commit."
          }
        />
      </section>
    );
  }

  if (!hydrated || !session) {
    return <LoadingShell />;
  }

  // ── Render ──────────────────────────────────────────────────────
  return (
    <section className="app-page log-editor-page">
      <PageHeader
        title={session.workoutSnapshot?.workoutName ?? "Log Workout"}
        subtitle={
          session.workoutSnapshot
            ? `Logging ${session.workoutSnapshot.commitName} (${session.workoutSnapshot.commitHash.slice(
                0,
                7,
              )})`
            : "Ad-hoc session"
        }
        actions={<DraftIndicator lastSavedAt={draft.lastSavedAt} />}
      />

      {restoredFromDraft ? (
        <div className="log-editor-banner" role="status">
          Restored from your local draft. Keep editing where you left off or
          discard to start fresh.
        </div>
      ) : null}

      <MetadataFields
        performedAt={session.performedAt}
        notes={session.notes}
        rpe={session.rpe}
        disabled={saveMutation.isPending}
        errors={fieldErrors}
        onPerformedAtChange={handlePerformedAtChange}
        onNotesChange={handleNotesChange}
        onRpeChange={handleRpeChange}
      />

      <div className="log-editor-exercises">
        {session.exercises.length === 0 ? (
          <p className="repo-detail-note">
            This session has no exercises. Start one from a workout via{" "}
            <Link href="/log">the log hub</Link> and pick a workout commit.
          </p>
        ) : (
          session.exercises.map((exercise, idx) => (
            <SetLoggerWithErrors
              key={exercise.rowId}
              exercise={exercise}
              exerciseIndex={idx}
              disabled={saveMutation.isPending}
              errors={fieldErrors}
              onSetChange={handleSetChange}
              onAddSet={handleAddSet}
              onRemoveSet={handleRemoveSet}
            />
          ))
        )}
      </div>

      <footer className="log-editor-footer">
        <button
          type="button"
          className="btn-secondary"
          onClick={() => setConfirmDiscard(true)}
          disabled={saveMutation.isPending}
        >
          <Trash2 size={14} aria-hidden="true" /> Discard
        </button>
        <div className="log-editor-footer-right">
          <p className="log-editor-filled-count">
            {filledCount} set{filledCount === 1 ? "" : "s"} logged
          </p>
          <button
            type="button"
            className="btn-primary"
            onClick={handleSave}
            disabled={!canSave}
          >
            <Save size={14} aria-hidden="true" />
            {saveMutation.isPending ? "Saving..." : "Save Workout"}
          </button>
        </div>
      </footer>

      {confirmDiscard ? (
        <ConfirmDialog
          title="Discard this draft?"
          message="Your local session will be deleted. This cannot be undone."
          confirmLabel="Discard"
          cancelLabel="Keep editing"
          variant="danger"
          onConfirm={handleDiscardDraft}
          onCancel={() => setConfirmDiscard(false)}
        />
      ) : null}
    </section>
  );
}

// ── Presentation helpers ───────────────────────────────────────────────

function MetadataFields({
  performedAt,
  notes,
  rpe,
  disabled,
  errors,
  onPerformedAtChange,
  onNotesChange,
  onRpeChange,
}: {
  performedAt: string;
  notes: string;
  rpe: number | null;
  disabled: boolean;
  errors: ValidationErrors;
  onPerformedAtChange: (value: string) => void;
  onNotesChange: (value: string) => void;
  onRpeChange: (value: number | null) => void;
}) {
  const dateValue = performedAt.slice(0, 10); // YYYY-MM-DD for <input type=date>
  return (
    <section
      className="log-editor-metadata"
      aria-labelledby="log-metadata-title"
    >
      <h2 id="log-metadata-title" className="log-editor-section-title">
        Session details
      </h2>
      <div className="log-editor-metadata-grid">
        <label className="form-field">
          <span className="form-label">Date</span>
          <input
            type="date"
            className="form-input"
            value={dateValue}
            disabled={disabled}
            onChange={(e) => onPerformedAtChange(toIsoDateTime(e.target.value))}
            aria-invalid={errors.performed_at ? "true" : undefined}
          />
          {errors.performed_at ? (
            <span className="field-error">{errors.performed_at[0]}</span>
          ) : null}
        </label>
        <label className="form-field">
          <span className="form-label">RPE (1–10)</span>
          <input
            type="number"
            min={1}
            max={10}
            className="form-input"
            value={rpe ?? ""}
            disabled={disabled}
            onChange={(e) => {
              const v = e.target.value.trim();
              if (v === "") onRpeChange(null);
              else {
                const n = Number.parseInt(v, 10);
                if (Number.isFinite(n)) onRpeChange(n);
              }
            }}
            aria-invalid={errors.rpe ? "true" : undefined}
          />
          {errors.rpe ? (
            <span className="field-error">{errors.rpe[0]}</span>
          ) : null}
        </label>
      </div>
      <label className="form-field">
        <span className="form-label">Notes</span>
        <textarea
          className="form-input"
          value={notes}
          disabled={disabled}
          rows={3}
          maxLength={5050}
          onChange={(e) => onNotesChange(e.target.value)}
          placeholder="How did it feel? Anything to track for next time?"
          aria-invalid={errors.notes ? "true" : undefined}
        />
        {errors.notes ? (
          <span className="field-error">{errors.notes[0]}</span>
        ) : null}
      </label>
    </section>
  );
}

function SetLoggerWithErrors({
  exercise,
  exerciseIndex,
  disabled,
  errors,
  onSetChange,
  onAddSet,
  onRemoveSet,
}: {
  exercise: LogSessionExercise;
  exerciseIndex: number;
  disabled: boolean;
  errors: ValidationErrors;
  onSetChange: (
    exerciseIndex: number,
    setIndex: number,
    patch: Partial<Pick<LogSet, "reps" | "weightKg" | "rir">>,
  ) => void;
  onAddSet: (exerciseIndex: number) => void;
  onRemoveSet: (exerciseIndex: number, setIndex: number) => void;
}) {
  const perExerciseErrors = useMemo(() => {
    const prefix = `exercises.${exerciseIndex}.`;
    return Object.entries(errors)
      .filter(([k]) => k.startsWith(prefix))
      .map(([, v]) => v[0])
      .filter((msg): msg is string => !!msg);
  }, [errors, exerciseIndex]);
  return (
    <div className="log-editor-exercise-block">
      <SetLogger
        exercise={exercise}
        exerciseIndex={exerciseIndex}
        disabled={disabled}
        onSetChange={onSetChange}
        onAddSet={onAddSet}
        onRemoveSet={onRemoveSet}
      />
      {perExerciseErrors.length > 0 ? (
        <ul className="log-editor-exercise-errors" role="alert">
          {perExerciseErrors.map((msg, i) => (
            <li key={i} className="field-error">
              {msg}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

// ── Utility ─────────────────────────────────────────────────────────────

function numericOrNull(v: string | null): number | null {
  if (v === null) return null;
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : null;
}

/**
 * MT-189 defensive guard. `URLSearchParams.get(key)` returns `""` when a
 * param is present-but-empty (`?owner=&slug=`), and `null` when the key
 * is absent. The plain `param !== null` check let empty strings through
 * and the consumer issued `GET /users//workouts//commits/{id}` (note the
 * `//`) → 404 → blank error shell. `isPresent` rejects both shapes so a
 * malformed call site can never re-trigger the bug.
 */
function isPresent(v: string | null): v is string {
  return v !== null && v !== "";
}

function nowIsoDate(): string {
  // Local-day ISO so the default "today" matches the user's wall clock.
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:00`;
}

function toIsoDateTime(yyyyMmDd: string): string {
  // Keep the existing HH:MM if possible; for now always default to noon.
  if (!yyyyMmDd) return "";
  return `${yyyyMmDd}T12:00:00`;
}

export { sessionIdFromDraftKey };
