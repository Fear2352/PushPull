"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { Checkbox } from "@/components/ui/Checkbox";
import {
  addDaysToIsoDate,
  daysBetween,
} from "@/components/active-programs/ActivateProgramDialog";
import type { UserActiveProgram, ValidationErrors } from "@/lib/types";

/**
 * Dialog for `PUT /active-programs/{id}` — only `end_date` and
 * `repeat_forever` are mutable (per `UpdateActiveProgramRequest::rules()`).
 * Start date cannot be changed without deactivating and re-activating.
 *
 * The dialog owns its internal state and rehydrates on (re-)open via the
 * React 19 "set state during render" sentinel.
 */
export function EditActiveProgramDialog({
  isOpen,
  activeProgram,
  isSubmitting = false,
  fieldErrors,
  onConfirm,
  onCancel,
}: {
  isOpen: boolean;
  activeProgram: UserActiveProgram | null;
  isSubmitting?: boolean;
  fieldErrors?: ValidationErrors;
  onConfirm: (payload: {
    end_date: string | null;
    repeat_forever: boolean;
  }) => void;
  onCancel: () => void;
}) {
  const [endDate, setEndDate] = useState("");
  const [repeatForever, setRepeatForever] = useState(false);

  // Rehydrate when the modal (re-)opens or the target program changes.
  const [seenKey, setSeenKey] = useState<string>("");
  const key = isOpen && activeProgram ? `${activeProgram.id}:open` : "closed";
  if (key !== seenKey) {
    setSeenKey(key);
    if (isOpen && activeProgram) {
      setEndDate(activeProgram.end_date ?? "");
      setRepeatForever(activeProgram.repeat_forever);
    }
  }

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

  if (!isOpen || !activeProgram) return null;
  if (typeof document === "undefined") return null;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;
    onConfirm({
      end_date: endDate.trim() === "" ? null : endDate,
      repeat_forever: repeatForever,
    });
  };

  // Phase 69 / MT-188 — bounded cycling preview. Mirrors
  // `ActivateProgramDialog`: drop the soft `max=` clamp + warning hint,
  // surface a cycle-count preview when the user picks an `end_date` past
  // the natural ceiling. The engine cycles inside `[start, end]` when
  // `end_date` is set and `repeat_forever` is false.
  const naturalEndDate =
    activeProgram.start_date && activeProgram.total_days > 0
      ? addDaysToIsoDate(activeProgram.start_date, activeProgram.total_days - 1)
      : null;
  const showCyclePreview =
    !repeatForever &&
    endDate !== "" &&
    naturalEndDate !== null &&
    endDate > naturalEndDate;
  const cycleCount =
    showCyclePreview && activeProgram.start_date
      ? Math.ceil(
          (daysBetween(activeProgram.start_date, endDate) + 1) /
            activeProgram.total_days,
        )
      : 0;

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
        className="dialog-panel edit-active-program-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="edit-active-program-title"
      >
        <header className="dialog-header">
          <h2 id="edit-active-program-title" className="dialog-title">
            Edit active program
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

        <form
          id="edit-active-program-form"
          onSubmit={handleSubmit}
          className="dialog-body"
          noValidate
        >
          <p className="edit-active-program-meta">
            {activeProgram.program_commit?.program_name ?? "Program"}
            {" · started "}
            {activeProgram.start_date}
          </p>

          <div className="form-field">
            <label htmlFor="edit-active-program-end" className="form-label">
              End date <span className="form-label-optional">(optional)</span>
            </label>
            <input
              id="edit-active-program-end"
              type="date"
              className="form-input"
              value={endDate}
              min={activeProgram.start_date}
              onChange={(e) => setEndDate(e.target.value)}
              disabled={isSubmitting || repeatForever}
              aria-invalid={fieldErrors?.end_date ? "true" : undefined}
              aria-describedby={
                fieldErrors?.end_date
                  ? "edit-active-program-end-error"
                  : showCyclePreview
                    ? "edit-active-program-end-hint"
                    : undefined
              }
            />
            {fieldErrors?.end_date?.[0] ? (
              <p id="edit-active-program-end-error" className="field-error">
                {fieldErrors.end_date[0]}
              </p>
            ) : showCyclePreview ? (
              <p
                id="edit-active-program-end-hint"
                className="form-hint"
                data-testid="end-date-cycle-preview"
              >
                Program runs {activeProgram.total_days}{" "}
                {activeProgram.total_days === 1 ? "day" : "days"}; will cycle{" "}
                {cycleCount} {cycleCount === 1 ? "time" : "times"} through{" "}
                {endDate}.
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
              <span>
                Repeat forever (cycle through the program indefinitely)
              </span>
            </label>
          </div>

        </form>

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
            form="edit-active-program-form"
            className="btn-primary"
            disabled={isSubmitting}
          >
            {isSubmitting ? "Saving..." : "Save"}
          </button>
        </footer>
      </div>
    </div>,
    document.body
  );
}
