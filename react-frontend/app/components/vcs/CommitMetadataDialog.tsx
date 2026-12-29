"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { ValidationErrors } from "@/lib/types";

/**
 * Shared modal that captures commit name + message in all six
 * create/new-commit contexts (bundles / workouts / programs × create /
 * new-commit). Callers mount it conditionally (`isOpen && <Dialog ... />`)
 * and pass prefilled defaults.
 *
 * Contract (per architecture doc → Repo Creation → CommitMetadataDialog):
 *  - [Cancel] closes the dialog; the parent preserves its main form state.
 *  - [Commit] (relabelled via `submitLabel`) fires `onConfirm(name, message)`.
 *  - While `isSubmitting === true` the submit button is disabled and its
 *    label flips to `submittingLabel` (or a "…" variant of `submitLabel`).
 *    Cancel stays enabled so the user can abort.
 *  - 422 field errors from the parent mutation render below the relevant
 *    input. Keys mirror the backend payload: `name`, `message`, plus a
 *    generic top-level `_message` for any non-field error.
 *
 * Accessibility: renders into `document.body` via a portal so it can escape
 * any clipping ancestor. Focus moves to the name input on mount and is
 * restored to the previously focused element on unmount. Escape closes the
 * dialog, so does clicking the backdrop. Body scroll is locked while open.
 *
 * The dialog intentionally owns its own controlled `name`/`message` state
 * so the parent does not have to thread form values through props. It
 * resets whenever `isOpen` flips from false → true so re-opening the dialog
 * after a previous cancel starts fresh (defaults re-applied).
 */
export function CommitMetadataDialog({
  isOpen,
  title,
  description,
  submitLabel,
  submittingLabel,
  defaultName,
  defaultMessage,
  isSubmitting = false,
  fieldErrors,
  onConfirm,
  onCancel,
}: {
  isOpen: boolean;
  title: string;
  /** Optional explanatory paragraph shown above the inputs. */
  description?: string;
  submitLabel: string;
  /** Label shown on the submit button while the mutation is pending. */
  submittingLabel?: string;
  defaultName: string;
  defaultMessage: string;
  isSubmitting?: boolean;
  fieldErrors?: ValidationErrors;
  onConfirm: (name: string, message: string) => void;
  onCancel: () => void;
}) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const nameInputRef = useRef<HTMLInputElement>(null);

  // Controlled form state. Reset on (re-)open via the sentinel below so
  // re-opening after cancel restores the current defaults.
  const [name, setName] = useState(defaultName);
  const [message, setMessage] = useState(defaultMessage);
  const [wasOpen, setWasOpen] = useState(isOpen);
  if (isOpen !== wasOpen) {
    setWasOpen(isOpen);
    if (isOpen) {
      setName(defaultName);
      setMessage(defaultMessage);
    }
  }

  // Body-scroll lock + focus management + Escape-to-close. Only active while
  // isOpen is true so the hook shape is stable across renders.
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
    // Move focus to the name input; use a microtask so the element is
    // mounted before we try to focus it.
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
    // Trim both fields before handing off. The backend's
    // StoreExerciseBundleRequest trims these too but we also trim client-
    // side so users don't submit whitespace-only content by accident.
    onConfirm(name.trim(), message.trim());
  };

  const nameError = fieldErrors?.commit_name?.[0] ?? fieldErrors?.name?.[0];
  const messageError =
    fieldErrors?.commit_message?.[0] ?? fieldErrors?.message?.[0];

  return createPortal(
    <div
      className="commit-metadata-backdrop"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget && !isSubmitting) {
          onCancel();
        }
      }}
    >
      <div
        ref={dialogRef}
        className="commit-metadata-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="commit-metadata-title"
        aria-describedby={description ? "commit-metadata-desc" : undefined}
      >
        <h2 id="commit-metadata-title" className="commit-metadata-title">
          {title}
        </h2>
        {description ? (
          <p id="commit-metadata-desc" className="commit-metadata-description">
            {description}
          </p>
        ) : null}

        <form onSubmit={handleSubmit} noValidate>
          <div className="form-field">
            <label htmlFor="commit-metadata-name" className="form-label">
              Name
            </label>
            <input
              ref={nameInputRef}
              id="commit-metadata-name"
              type="text"
              className="form-input"
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={255}
              disabled={isSubmitting}
              aria-invalid={nameError ? "true" : undefined}
              aria-describedby={nameError ? "commit-metadata-name-error" : undefined}
            />
            {nameError ? (
              <p id="commit-metadata-name-error" className="field-error">
                {nameError}
              </p>
            ) : null}
          </div>

          <div className="form-field">
            <label htmlFor="commit-metadata-message" className="form-label">
              Message
            </label>
            <textarea
              id="commit-metadata-message"
              className="form-input"
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              maxLength={5000}
              rows={3}
              disabled={isSubmitting}
              aria-invalid={messageError ? "true" : undefined}
              aria-describedby={
                messageError ? "commit-metadata-message-error" : undefined
              }
            />
            {messageError ? (
              <p id="commit-metadata-message-error" className="field-error">
                {messageError}
              </p>
            ) : null}
          </div>

          <div className="commit-metadata-actions">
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
              className="btn-primary"
              disabled={isSubmitting || name.trim().length === 0}
            >
              {isSubmitting ? submittingLabel ?? `${submitLabel}...` : submitLabel}
            </button>
          </div>
        </form>
      </div>
    </div>,
    document.body
  );
}
