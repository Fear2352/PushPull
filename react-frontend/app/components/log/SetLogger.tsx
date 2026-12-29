"use client";

import { Minus, Plus, Trash2 } from "lucide-react";
import type { LogSessionExercise, LogSet } from "./session";
import { useWeightUnit } from "@/lib/hooks/useWeightUnit";

/**
 * Per-exercise set table for the /log/new editor.
 *
 * Columns (top → bottom mobile, left → right desktop): set number, reps,
 * weight (labelled kg/lbs from `useWeightUnit`), RIR, remove. An "Add set"
 * button at the bottom appends a blank row.
 *
 * The component is fully controlled: every change fires back through the
 * `onChange` callbacks. The parent holds the `LogSessionState`, so IDB
 * auto-save and submit build the wire payload from a single source.
 *
 * Weight handling:
 *   - Internal state is in kilograms (canonical unit).
 *   - The input's `value` is derived via `fromKg()` so switching the
 *     weight unit setting re-renders all values in the new unit.
 *   - On input change, `toKg()` converts the typed number back to kg
 *     before updating the parent. Floating point noise is bounded by
 *     the submit-time rounding in `buildLogSubmission`.
 */
export interface SetLoggerProps {
  exercise: LogSessionExercise;
  /** Index of this exercise within the parent session. Used for aria ids. */
  exerciseIndex: number;
  disabled?: boolean;
  onSetChange: (
    exerciseIndex: number,
    setIndex: number,
    patch: Partial<Pick<LogSet, "reps" | "weightKg" | "rir">>,
  ) => void;
  onAddSet: (exerciseIndex: number) => void;
  onRemoveSet: (exerciseIndex: number, setIndex: number) => void;
}

export function SetLogger({
  exercise,
  exerciseIndex,
  disabled = false,
  onSetChange,
  onAddSet,
  onRemoveSet,
}: SetLoggerProps) {
  const { unit, fromKg, toKg } = useWeightUnit();
  const baseId = `set-logger-${exerciseIndex}`;

  const targetRangeLabel =
    exercise.targetRepRangeMin !== null && exercise.targetRepRangeMax !== null
      ? exercise.targetRepRangeMin === exercise.targetRepRangeMax
        ? `${exercise.targetRepRangeMin} reps`
        : `${exercise.targetRepRangeMin}–${exercise.targetRepRangeMax} reps`
      : null;

  return (
    <section
      className="set-logger"
      aria-labelledby={`${baseId}-title`}
      data-exercise-index={exerciseIndex}
    >
      <header className="set-logger-header">
        <div className="set-logger-title-row">
          <h3 id={`${baseId}-title`} className="set-logger-title">
            {exercise.exerciseName}
          </h3>
          {exercise.contextLabel ? (
            <span className="set-logger-context">{exercise.contextLabel}</span>
          ) : null}
        </div>
        {targetRangeLabel ? (
          <p className="set-logger-target">Target: {targetRangeLabel}</p>
        ) : null}
      </header>

      <div className="set-logger-table" role="table" aria-label="Sets">
        <div className="set-logger-row set-logger-row-head" role="row">
          <span role="columnheader" className="set-logger-col-set">
            Set
          </span>
          <span role="columnheader" className="set-logger-col-reps">
            Reps
          </span>
          <span role="columnheader" className="set-logger-col-weight">
            Weight ({unit})
          </span>
          <span role="columnheader" className="set-logger-col-rir">
            RIR
          </span>
          <span
            role="columnheader"
            className="set-logger-col-actions"
            aria-label="Actions"
          />
        </div>

        {exercise.sets.map((set, setIndex) => {
          const weightDisplay =
            set.weightKg === null ? "" : String(round2(fromKg(set.weightKg)));
          const rowId = `${baseId}-row-${set.rowId}`;
          return (
            <div
              className="set-logger-row set-logger-row-body"
              role="row"
              key={set.rowId}
              data-set-index={setIndex}
            >
              <span role="cell" className="set-logger-col-set">
                <span className="set-logger-set-num">{setIndex + 1}</span>
              </span>
              <span role="cell" className="set-logger-col-reps">
                <input
                  id={`${rowId}-reps`}
                  type="number"
                  inputMode="numeric"
                  min={0}
                  step={1}
                  className="form-input"
                  value={set.reps ?? ""}
                  disabled={disabled}
                  aria-label={`Reps for set ${setIndex + 1}`}
                  onChange={(e) =>
                    onSetChange(exerciseIndex, setIndex, {
                      reps: parseIntOrNull(e.target.value),
                    })
                  }
                />
              </span>
              <span role="cell" className="set-logger-col-weight">
                <input
                  id={`${rowId}-weight`}
                  type="number"
                  inputMode="decimal"
                  min={0}
                  step={0.5}
                  className="form-input"
                  value={weightDisplay}
                  disabled={disabled}
                  aria-label={`Weight for set ${setIndex + 1} in ${unit}`}
                  onChange={(e) => {
                    const parsed = parseFloatOrNull(e.target.value);
                    onSetChange(exerciseIndex, setIndex, {
                      weightKg: parsed === null ? null : toKg(parsed),
                    });
                  }}
                />
              </span>
              <span role="cell" className="set-logger-col-rir">
                <input
                  id={`${rowId}-rir`}
                  type="number"
                  inputMode="numeric"
                  min={0}
                  step={1}
                  className="form-input"
                  value={set.rir ?? ""}
                  disabled={disabled}
                  aria-label={`RIR for set ${setIndex + 1}`}
                  onChange={(e) =>
                    onSetChange(exerciseIndex, setIndex, {
                      rir: parseIntOrNull(e.target.value),
                    })
                  }
                />
              </span>
              <span role="cell" className="set-logger-col-actions">
                <button
                  type="button"
                  className="set-logger-remove"
                  disabled={disabled}
                  aria-label={`Remove set ${setIndex + 1}`}
                  onClick={() => onRemoveSet(exerciseIndex, setIndex)}
                >
                  {exercise.sets.length === 1 ? (
                    <Minus size={14} aria-hidden="true" />
                  ) : (
                    <Trash2 size={14} aria-hidden="true" />
                  )}
                </button>
              </span>
            </div>
          );
        })}
      </div>

      <div className="set-logger-footer">
        <button
          type="button"
          className="set-logger-add"
          disabled={disabled}
          onClick={() => onAddSet(exerciseIndex)}
        >
          <Plus size={14} aria-hidden="true" /> Add set
        </button>
      </div>
    </section>
  );
}

function parseIntOrNull(value: string): number | null {
  const trimmed = value.trim();
  if (trimmed === "") return null;
  const n = Number.parseInt(trimmed, 10);
  return Number.isFinite(n) ? n : null;
}

function parseFloatOrNull(value: string): number | null {
  const trimmed = value.trim();
  if (trimmed === "") return null;
  const n = Number.parseFloat(trimmed);
  return Number.isFinite(n) ? n : null;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}
