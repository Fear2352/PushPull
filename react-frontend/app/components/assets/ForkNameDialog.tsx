"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import type { RepoKind } from "@/lib/urls/repoUrls";

/**
 * Shared collision-retry dialog for the fork flow.
 *
 * When a user clicks Fork on another user's repo, the POST attempts to
 * create a new repo for the forker with the origin's name. If the forker
 * already has a repo with the same slug, the backend returns 422 with a
 * name collision error. The fork mutation's `onError` opens this dialog
 * pre-filled with the origin's name so the user can pick a different
 * name; Confirm re-fires the mutation with `{ name: userProvidedName }`
 * in the payload, and on another 422 the dialog stays open with the new
 * server message surfaced inline under the input.
 *
 * Mounted from every fork call site — detail pages (exercise, bundle,
 * workout, program), discover cards, user profile repo lists. One shared
 * component means one retry UX across the whole product.
 *
 * Design notes:
 *  - Portal-rendered into `document.body` so it escapes any clipping
 *    parent.
 *  - Body scroll is locked while open. Previous scroll state is restored
 *    on unmount.
 *  - Escape and backdrop-click close the dialog only when NOT submitting
 *    (submit-guard triple: disabled, early-return, pending label).
 *  - The input is focused on open via a microtask so it's mounted first.
 *  - The controlled form state resets when the dialog is re-opened (via
 *    the React 19 "set state during render" sentinel pattern, so this
 *    component is compatible with the `react-hooks/set-state-in-effect`
 *    lint rule).
 *  - The submit button is disabled while submitting OR while the trimmed
 *    name is empty, matching the existing form-submit convention from
 *    CommitMetadataDialog.
 *  - The shell uses the canonical `.dialog-backdrop` / `.dialog-panel` /
 *    `.dialog-header` / `.dialog-body` / `.dialog-actions` classes shared
 *    with `ActivateProgramDialog`, `LogWorkoutDialog`, `ModifierEditor`,
 *    `EditActiveProgramDialog`. The submit button lives in
 *    `.dialog-actions` outside the `<form>` tag and binds back via
 *    `form="fork-name-dialog-form"` — same pattern `EditActiveProgramDialog`
 *    uses.
 *
 * Phase FR1 (repo slug rework) introduced this component as a shell. FR2
 * wired it into every fork call site. Phase 66 (MT-185) replaced bespoke
 * `.fork-name-dialog*` classes (which had no matching CSS rules) with
 * the shared dialog primitives so the dialog actually renders as a modal
 * instead of bare body-flow content.
 */
export function ForkNameDialog({
  isOpen,
  originName,
  originKind,
  isSubmitting = false,
  fieldError,
  onConfirm,
  onCancel,
}: {
  isOpen: boolean;
  /** Original repo name. Used as the initial input value. */
  originName: string;
  /**
   * Repo kind of the origin. Currently used only for copy variation
   * ("fork this exercise" vs. "fork this bundle") but accepted as a prop
   * so FR2 call sites don't have to compute it separately.
   */
  originKind: RepoKind;
  /** True while the fork mutation is in flight. */
  isSubmitting?: boolean;
  /**
   * 422 `errors.name[0]` from the most recent fork attempt. When set, the
   * dialog renders it below the input and marks the field as invalid.
   */
  fieldError?: string;
  /** Called with the trimmed new name when the user confirms. */
  onConfirm: (name: string) => void;
  /** Called when the user cancels (button, Escape, or backdrop click). */
  onCancel: () => void;
}) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const nameInputRef = useRef<HTMLInputElement>(null);

  // Controlled input state. Reset on (re-)open via a sentinel so the
  // dialog starts fresh every time it opens — if the user cancels and the
  // caller re-opens after a second collision, the current `originName`
  // prop wins.
  const [name, setName] = useState(originName);
  const [wasOpen, setWasOpen] = useState(isOpen);
  if (isOpen !== wasOpen) {
    setWasOpen(isOpen);
    if (isOpen) {
      setName(originName);
    }
  }

  // Body-scroll lock + focus management + Escape-to-close. Only active
  // while isOpen is true so the hook shape is stable across renders.
  useEffect(() => {
    if (!isOpen) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !isSubmitting) {
        onCancel();
      }
    };
    document.addEventListener("keydown", handleKey);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const previouslyFocused = document.activeElement as HTMLElement | null;
    // Microtask so the input is mounted before we focus it.
    queueMicrotask(() => nameInputRef.current?.focus());
    return () => {
      document.removeEventListener("keydown", handleKey);
      document.body.style.overflow = previousOverflow;
      previouslyFocused?.focus?.();
    };
  }, [isOpen, isSubmitting, onCancel]);

  if (!isOpen) return null;
  if (typeof document === "undefined") return null;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;
    const trimmed = name.trim();
    if (trimmed.length === 0) return;
    onConfirm(trimmed);
  };

  const title = `Fork this ${kindLabel(originKind)}`;
  const description =
    "You already have a repo with this name. Pick a new name for your fork.";

  return createPortal(
    <div
      className="dialog-backdrop"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget && !isSubmitting) {
          onCancel();
        }
      }}
    >
      <div
        ref={dialogRef}
        className="dialog-panel fork-name-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="fork-name-dialog-title"
        aria-describedby="fork-name-dialog-description"
      >
        <header className="dialog-header">
          <h2 id="fork-name-dialog-title" className="dialog-title">
            {title}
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
          id="fork-name-dialog-form"
          onSubmit={handleSubmit}
          className="dialog-body"
          noValidate
        >
          <p
            id="fork-name-dialog-description"
            className="fork-name-dialog-description"
          >
            {description}
          </p>

          <div className="form-field">
            <label htmlFor="fork-name-dialog-name" className="form-label">
              Name
            </label>
            <input
              ref={nameInputRef}
              id="fork-name-dialog-name"
              type="text"
              className="form-input"
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={255}
              disabled={isSubmitting}
              aria-invalid={fieldError ? "true" : undefined}
              aria-describedby={
                fieldError ? "fork-name-dialog-name-error" : undefined
              }
            />
            {fieldError ? (
              <p
                id="fork-name-dialog-name-error"
                className="field-error"
                role="alert"
              >
                {fieldError}
              </p>
            ) : null}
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
            form="fork-name-dialog-form"
            className="btn-primary"
            disabled={isSubmitting || name.trim().length === 0}
          >
            {isSubmitting ? "Forking..." : "Fork"}
          </button>
        </footer>
      </div>
    </div>,
    document.body
  );
}

function kindLabel(kind: RepoKind): string {
  switch (kind) {
    case "exercises":
      return "exercise";
    case "bundles":
      return "bundle";
    case "workouts":
      return "workout";
    case "programs":
      return "program";
  }
}
