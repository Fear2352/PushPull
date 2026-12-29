"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useQuery } from "@tanstack/react-query";
import { X } from "lucide-react";
import { Checkbox } from "@/components/ui/Checkbox";
import { UnifiedFilterPanel } from "@/components/filters/UnifiedFilterPanel";
import { getProgramCommits } from "@/lib/api/programs";
import { useProgramPickerFilters } from "@/lib/hooks/useLibraryPickerFilters";
import { STALE_TIMES } from "@/lib/queryClient";
import type { Program, ProgramCommitListItem, ValidationErrors } from "@/lib/types";

/**
 * Three-step dialog for `POST /active-programs`:
 *
 *   1. Search and pick a program from the user's library.
 *   2. Pick one of that program's commits (pins the active program to a
 *      specific version — this is the SHA-style identity).
 *   3. Fill in `start_date`, optional `end_date`, and `repeat_forever`.
 *
 * The dialog owns its internal state and resets on (re-)open via the React 19
 * "set state during render" sentinel. Inline 422 errors render below each
 * field. The confirm button is gated by the submit-guard triple
 * (`disabled={isSubmitting}` + `if (isSubmitting) return` in the handler +
 * pending label).
 *
 * Portal-rendered so it escapes any clipping ancestor. Body scroll is locked
 * while open. Escape and backdrop click both cancel (unless submitting).
 */
export function ActivateProgramDialog({
  isOpen,
  isSubmitting = false,
  fieldErrors,
  formError,
  initialProgram,
  onConfirm,
  onCancel,
}: {
  isOpen: boolean;
  isSubmitting?: boolean;
  fieldErrors?: ValidationErrors;
  /**
   * Non-422 error surfaced by the parent's mutation handler — rendered
   * inline inside the dialog instead of (or alongside) the global
   * toast. Used by the activate flow to soften unexpected 5xx fallout
   * from corrupt-merge program commits while the data-fix migration
   * still has commits in flight (vcs_engine_fixes.md Phase D.3).
   */
  formError?: string;
  /**
   * Pre-seed the dialog at step 2 (`commit`) with this program already
   * selected. Used by the program-detail page's `Activate Program`
   * primary action (Phase 49 / MT-136) so the user lands directly on
   * version-pick instead of re-navigating the program list.
   */
  initialProgram?: Program | null;
  onConfirm: (payload: {
    program_commit_id: number;
    start_date: string;
    end_date: string | null;
    repeat_forever: boolean;
  }) => void;
  onCancel: () => void;
}) {
  // ── Internal state ────────────────────────────────────────────────
  const [step, setStep] = useState<"program" | "commit" | "schedule">("program");
  const [selectedProgram, setSelectedProgram] = useState<Program | null>(null);
  const [selectedCommit, setSelectedCommit] = useState<ProgramCommitListItem | null>(
    null
  );
  const [startDate, setStartDate] = useState(() => todayIsoDate());
  const [endDate, setEndDate] = useState("");
  const [repeatForever, setRepeatForever] = useState(false);

  // React 19 "set state during render" reset-on-open sentinel. The
  // picker's filter state lives on the hook below; only dialog-scoped
  // step/selection state resets on open. When `initialProgram` is
  // supplied we skip step 1 and land on step 2 (`commit`) with the
  // program pre-selected — used by the per-program detail-page primary
  // action so the user doesn't re-pick the program they're already on.
  const [wasOpen, setWasOpen] = useState(isOpen);
  if (isOpen !== wasOpen) {
    setWasOpen(isOpen);
    if (isOpen) {
      setStep(initialProgram ? "commit" : "program");
      setSelectedProgram(initialProgram ?? null);
      setSelectedCommit(null);
      setStartDate(todayIsoDate());
      setEndDate("");
      setRepeatForever(false);
    }
  }

  // Focus restore + body-scroll lock + Escape-to-close.
  const dialogRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!isOpen) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !isSubmitting) onCancel();
    };
    document.addEventListener("keydown", handleKey);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const previouslyFocused = document.activeElement as HTMLElement | null;
    return () => {
      document.removeEventListener("keydown", handleKey);
      document.body.style.overflow = previousOverflow;
      previouslyFocused?.focus?.();
    };
  }, [isOpen, isSubmitting, onCancel]);

  // ── Queries (hooks must run unconditionally) ──────────────────────
  // Library-mirror program picker. Source pill swaps endpoint; cross-
  // owner picks auto-fork on `POST /active-programs` via
  // `ActiveProgramController::autoForkProgramCommitId` (H.4 backend
  // slice). `types` locked to `"program"`.
  const {
    panelProps: pickerPanelProps,
    query: programsQuery,
    source: pickerSource,
    debouncedSearch: pickerDebouncedSearch,
  } = useProgramPickerFilters({
    ariaLabel: "Activate program picker filters",
    enabled: isOpen && step === "program",
  });

  const commitsQuery = useQuery({
    queryKey: [
      "program",
      selectedProgram?.creator.username ?? "",
      selectedProgram?.slug ?? "",
      "commits",
      { page: 1, per_page: 20 },
    ],
    queryFn: () =>
      getProgramCommits(
        selectedProgram!.creator.username,
        selectedProgram!.slug,
        { page: 1, per_page: 20 },
      ).then((res) => res.data.data),
    enabled: isOpen && step === "commit" && selectedProgram !== null,
    staleTime: STALE_TIMES.commits,
  });

  // Early return AFTER all hooks.
  if (!isOpen) return null;
  if (typeof document === "undefined") return null;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;
    if (!selectedCommit) return;
    if (!startDate) return;
    onConfirm({
      program_commit_id: selectedCommit.id,
      start_date: startDate,
      end_date: endDate.trim() === "" ? null : endDate,
      repeat_forever: repeatForever,
    });
  };

  return createPortal(
    <div
      className="dialog-backdrop"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget && !isSubmitting) onCancel();
      }}
    >
      <div
        ref={dialogRef}
        className="dialog-panel activate-program-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="activate-program-title"
      >
        <header className="dialog-header">
          <h2 id="activate-program-title" className="dialog-title">
            Activate a program
          </h2>
          <button
            type="button"
            className="dialog-close"
            onClick={onCancel}
            aria-label="Close"
            disabled={isSubmitting}
          >
            <X size={16} aria-hidden="true" />
          </button>
        </header>

        <div className="dialog-body activate-program-body">
          {/* Breadcrumb */}
          <ol className="activate-program-steps" aria-label="Progress">
            <li data-active={step === "program" || undefined}>1. Program</li>
            <li data-active={step === "commit" || undefined}>2. Version</li>
            <li data-active={step === "schedule" || undefined}>3. Schedule</li>
          </ol>

          {step === "program" ? (
            <div className="unified-filter-picker-shell activate-program-picker-shell">
              <UnifiedFilterPanel {...pickerPanelProps} />
              <div
                className="unified-filter-picker-results"
                data-source={pickerSource}
              >
                <div className="activate-program-results">
                  {programsQuery.isLoading ? (
                    <p className="library-loading">Loading...</p>
                  ) : programsQuery.isError ? (
                    <p className="library-error">
                      Couldn&apos;t load programs.
                    </p>
                  ) : (programsQuery.data?.length ?? 0) === 0 ? (
                    <p className="library-loading">
                      {activateProgramEmptyStatePrompt(
                        pickerSource,
                        pickerDebouncedSearch,
                      )}
                    </p>
                  ) : (
                    <ul className="activate-program-list">
                      {programsQuery.data!.map((program) => (
                        <li key={program.id}>
                          <button
                            type="button"
                            className="activate-program-row"
                            onClick={() => {
                              setSelectedProgram(program);
                              setStep("commit");
                            }}
                          >
                            <span className="activate-program-row-name">
                              {program.name}
                            </span>
                            <span className="activate-program-row-meta">
                              by @{program.creator.username}
                            </span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>
            </div>
          ) : null}

          {step === "commit" && selectedProgram ? (
            <>
              <p className="activate-program-selected">
                <strong>Program:</strong> {selectedProgram.name}
                <button
                  type="button"
                  className="btn-ghost activate-program-change"
                  onClick={() => {
                    setStep("program");
                    setSelectedCommit(null);
                  }}
                >
                  Change
                </button>
              </p>
              <div className="activate-program-results">
                {commitsQuery.isLoading ? (
                  <p className="library-loading">Loading versions...</p>
                ) : commitsQuery.isError ? (
                  <p className="library-error">Couldn&apos;t load versions.</p>
                ) : (commitsQuery.data?.length ?? 0) === 0 ? (
                  <p className="library-loading">
                    This program has no commits yet.
                  </p>
                ) : (
                  <ul className="activate-program-list">
                    {commitsQuery.data?.map((commit) => (
                      <li key={commit.id}>
                        <button
                          type="button"
                          className="activate-program-row"
                          onClick={() => {
                            setSelectedCommit(commit);
                            setStep("schedule");
                          }}
                        >
                          <span className="activate-program-row-name">
                            {commit.name}
                          </span>
                          <span className="activate-program-row-meta">
                            <code>{commit.hash.slice(0, 7)}</code>
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </>
          ) : null}

          {step === "schedule" && selectedProgram && selectedCommit ? (() => {
            // Phase 69 / MT-188 — bounded cycling. The engine
            // (`ProgramPositionService::calculateDayIndex`) now treats a
            // set `end_date` as a cycling target when `repeat_forever` is
            // false, so the dialog drops the soft `max=` clamp and the
            // "regardless of end date" warning. Instead, when the user
            // picks an `end_date` past the program's natural end, surface
            // a *cycle-count preview* — informational, not a warning —
            // so they understand how many times the program will repeat
            // inside `[start_date, end_date]`.
            const naturalEndDate =
              startDate && selectedCommit.days_count > 0
                ? addDaysToIsoDate(startDate, selectedCommit.days_count - 1)
                : null;
            const showCyclePreview =
              !repeatForever &&
              endDate !== "" &&
              naturalEndDate !== null &&
              endDate > naturalEndDate;
            const cycleCount =
              showCyclePreview && startDate
                ? Math.ceil(
                    (daysBetween(startDate, endDate) + 1) /
                      selectedCommit.days_count,
                  )
                : 0;
            return (
            <form
              id="activate-program-schedule-form"
              onSubmit={handleSubmit}
              noValidate
              className="activate-program-schedule-form"
            >
              <p className="activate-program-selected">
                <strong>Program:</strong> {selectedProgram.name}
                {" · "}
                <strong>Version:</strong>{" "}
                <code>{selectedCommit.hash.slice(0, 7)}</code>
                <button
                  type="button"
                  className="btn-ghost activate-program-change"
                  onClick={() => setStep("commit")}
                >
                  Change
                </button>
              </p>

              <div className="form-field">
                <label
                  htmlFor="activate-program-start"
                  className="form-label form-label-required"
                >
                  Start date
                </label>
                <input
                  id="activate-program-start"
                  type="date"
                  className="form-input"
                  value={startDate}
                  onChange={(e) => setStartDate(e.target.value)}
                  required
                  disabled={isSubmitting}
                  aria-invalid={fieldErrors?.start_date ? "true" : undefined}
                  aria-describedby={
                    fieldErrors?.start_date
                      ? "activate-program-start-error"
                      : undefined
                  }
                />
                {fieldErrors?.start_date?.[0] ? (
                  <p
                    id="activate-program-start-error"
                    className="field-error"
                    role="alert"
                  >
                    {fieldErrors.start_date[0]}
                  </p>
                ) : null}
              </div>

              <div className="form-field">
                <label htmlFor="activate-program-end" className="form-label">
                  End date <span className="form-label-optional">(optional)</span>
                </label>
                <input
                  id="activate-program-end"
                  type="date"
                  className="form-input"
                  value={endDate}
                  min={startDate || undefined}
                  onChange={(e) => setEndDate(e.target.value)}
                  disabled={isSubmitting || repeatForever}
                  aria-invalid={fieldErrors?.end_date ? "true" : undefined}
                  aria-describedby={
                    fieldErrors?.end_date
                      ? "activate-program-end-error"
                      : showCyclePreview
                        ? "activate-program-end-hint"
                        : undefined
                  }
                />
                {fieldErrors?.end_date?.[0] ? (
                  <p
                    id="activate-program-end-error"
                    className="field-error"
                    role="alert"
                  >
                    {fieldErrors.end_date[0]}
                  </p>
                ) : showCyclePreview ? (
                  <p
                    id="activate-program-end-hint"
                    className="form-hint"
                    data-testid="end-date-cycle-preview"
                  >
                    Program runs {selectedCommit.days_count}{" "}
                    {selectedCommit.days_count === 1 ? "day" : "days"}; will
                    cycle {cycleCount}{" "}
                    {cycleCount === 1 ? "time" : "times"} through {endDate}.
                  </p>
                ) : null}
              </div>

              <div className="form-field">
                <label className="form-checkbox">
                  <Checkbox
                    checked={repeatForever}
                    onChange={(e) => {
                      setRepeatForever(e.target.checked);
                      if (e.target.checked) setEndDate("");
                    }}
                    disabled={isSubmitting}
                  />
                  <span>Repeat forever (cycle through the program indefinitely)</span>
                </label>
              </div>

              {fieldErrors?.program_commit_id?.[0] ? (
                <p className="field-error" role="alert">
                  {fieldErrors.program_commit_id[0]}
                </p>
              ) : null}

              {formError ? (
                <p className="field-error" role="alert">
                  {formError}
                </p>
              ) : null}
            </form>
            );
          })() : null}
        </div>

        {step === "schedule" && selectedProgram && selectedCommit ? (
          <footer className="dialog-actions">
            <button
              type="button"
              className="btn-ghost"
              onClick={onCancel}
              disabled={isSubmitting}
            >
              Cancel
            </button>
            <button
              type="submit"
              form="activate-program-schedule-form"
              className="btn-primary"
              disabled={isSubmitting || !startDate}
            >
              {isSubmitting ? "Activating..." : "Activate"}
            </button>
          </footer>
        ) : null}
      </div>
    </div>,
    document.body
  );
}

function todayIsoDate(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

/**
 * Add `delta` days to a YYYY-MM-DD string and return the result in the
 * same format. Uses local-time arithmetic to match how the backend
 * stores `start_date` / `end_date` (calendar days, not UTC instants).
 *
 * Returns the input verbatim if it doesn't parse cleanly so the dialog
 * never renders a stale or NaN-string max — the worst case is the
 * `max` falls back to `undefined` and the hint never fires.
 */
export function addDaysToIsoDate(iso: string, delta: number): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!m) return iso;
  const [, y, mo, da] = m;
  const d = new Date(Number(y), Number(mo) - 1, Number(da));
  if (Number.isNaN(d.getTime())) return iso;
  d.setDate(d.getDate() + delta);
  const yy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${yy}-${mm}-${dd}`;
}

/**
 * Phase 69 / MT-188 — count of calendar days between two `YYYY-MM-DD`
 * strings. Returns `endIso - startIso` as a non-negative integer; 0 when
 * the inputs are equal. Used to compute the bounded-cycling window
 * length for the activate / edit dialog cycle-count preview.
 *
 * Returns 0 if either input fails to parse — same defensive contract as
 * `addDaysToIsoDate`. The caller's `cycleCount` calculation falls back
 * to 0 cycles, which keeps the hint suppressed rather than rendering NaN.
 */
export function daysBetween(startIso: string, endIso: string): number {
  const ms = /^(\d{4})-(\d{2})-(\d{2})$/.exec(startIso);
  const me = /^(\d{4})-(\d{2})-(\d{2})$/.exec(endIso);
  if (!ms || !me) return 0;
  const start = new Date(Number(ms[1]), Number(ms[2]) - 1, Number(ms[3]));
  const end = new Date(Number(me[1]), Number(me[2]) - 1, Number(me[3]));
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return 0;
  const diffMs = end.getTime() - start.getTime();
  if (diffMs < 0) return 0;
  return Math.round(diffMs / 86400000);
}

function activateProgramEmptyStatePrompt(
  source: "library" | "hidden" | "public",
  debouncedSearch: string,
): string {
  if (debouncedSearch.length > 0) {
    return `No programs match "${debouncedSearch}".`;
  }
  if (source === "public") return "No public programs yet.";
  if (source === "hidden") return "No hidden programs.";
  return "You have no programs yet. Create one in the library.";
}
