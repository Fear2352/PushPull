"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useMutation } from "@tanstack/react-query";
import axios from "axios";
import { requestAccountDeletion } from "@/lib/api/auth";

/**
 * Account-deletion request dialog (`delete_account.md` Phase B.2).
 *
 * Two-gate confirmation matching the backend's `DeleteAccountRequestRequest`:
 *  1. Current password (Laravel `current_password:web` rule, 422 inline on
 *     mismatch).
 *  2. Typed string `delete <username>` (lowercase, exact). The submit button
 *     stays disabled client-side until both are valid; the server is the
 *     authoritative gate.
 *
 * Built as a dedicated dialog (not the generic `<ConfirmDialog>`) for the
 * same reason `LogoutOthersDialog` is dedicated — the body needs real form
 * fields, validation, and inline 422 error handling, which the minimal
 * generic dialog API doesn't cover.
 *
 * Behavior:
 *  - Renders into a portal so it escapes any clipping ancestor.
 *  - Locks body scroll while open.
 *  - Closes on Escape, on backdrop click, or on Cancel.
 *  - Submit: POST `/user/me/delete-request`. On 204 success, calls `onSent`
 *    so the parent can swap to the "Check your email" banner. Dialog does
 *    NOT close on success — the parent component owns the post-success UI.
 *  - 422 on `password`: rendered under the password input.
 *  - 422 on `confirmation`: rendered under the typed-string input (rare —
 *    client-side validation prevents this in practice; covered for the
 *    server-as-source-of-truth case).
 */
export function DeleteAccountDialog({
  username,
  onClose,
  onSent,
}: {
  username: string;
  onClose: () => void;
  onSent: () => void;
}) {
  const expected = `delete ${username}`;

  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  const passwordRef = useRef<HTMLInputElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);

  const mutation = useMutation({
    mutationFn: (data: { password: string; confirmation: string }) =>
      requestAccountDeletion(data),
    onSuccess: () => {
      onSent();
    },
    onError: (err) => {
      if (axios.isAxiosError(err) && err.response?.status === 422) {
        const errors = (err.response.data?.errors ?? {}) as Record<
          string,
          string[]
        >;
        const flat: Record<string, string> = {};
        for (const [field, messages] of Object.entries(errors)) {
          if (Array.isArray(messages) && messages.length > 0) {
            flat[field] = messages[0];
          }
        }
        setFieldErrors(flat);
        return;
      }
      // Other failures fall through to the global mutation cache toast.
      setFieldErrors({
        _generic: "Something went wrong. Please try again.",
      });
    },
  });

  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", handleKey);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    passwordRef.current?.focus();
    const previouslyFocused = document.activeElement as HTMLElement | null;
    return () => {
      document.removeEventListener("keydown", handleKey);
      document.body.style.overflow = previousOverflow;
      previouslyFocused?.focus?.();
    };
  }, [onClose]);

  if (typeof document === "undefined") return null;

  const submitDisabled =
    mutation.isPending ||
    password.length === 0 ||
    confirmation !== expected;

  const onSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (submitDisabled) return;
    setFieldErrors({});
    mutation.mutate({ password, confirmation });
  };

  return createPortal(
    <div
      className="confirm-dialog-backdrop"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={dialogRef}
        className="confirm-dialog confirm-dialog--wide"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="delete-account-title"
        aria-describedby="delete-account-message"
      >
        <h2 id="delete-account-title" className="confirm-dialog-title">
          Delete your account?
        </h2>
        <p id="delete-account-message" className="confirm-dialog-message">
          This permanently deletes your account, all your assets (exercises,
          bundles, workouts, programs, all commits), all your workout logs,
          all your stars, all your follows. <strong>This cannot be undone.</strong>
        </p>
        <form onSubmit={onSubmit} className="delete-account-form" noValidate>
          <div className="settings-field">
            <label
              htmlFor="delete-account-password"
              className="settings-field-label"
            >
              Current password
            </label>
            <input
              ref={passwordRef}
              id="delete-account-password"
              type="password"
              value={password}
              onChange={(e) => {
                setPassword(e.target.value);
                if (fieldErrors.password) {
                  setFieldErrors((prev) => {
                    const next = { ...prev };
                    delete next.password;
                    return next;
                  });
                }
              }}
              autoComplete="current-password"
              className="settings-field-input"
              aria-invalid={fieldErrors.password ? "true" : undefined}
              aria-describedby={
                fieldErrors.password
                  ? "delete-account-password-error"
                  : undefined
              }
              disabled={mutation.isPending}
            />
            {fieldErrors.password ? (
              <p
                id="delete-account-password-error"
                className="settings-field-error"
                role="alert"
              >
                {fieldErrors.password}
              </p>
            ) : null}
          </div>

          <div className="settings-field">
            <label
              htmlFor="delete-account-confirmation"
              className="settings-field-label"
            >
              Type{" "}
              <code className="delete-account-typed-string">{expected}</code> to
              confirm
            </label>
            <input
              id="delete-account-confirmation"
              type="text"
              value={confirmation}
              onChange={(e) => {
                setConfirmation(e.target.value);
                if (fieldErrors.confirmation) {
                  setFieldErrors((prev) => {
                    const next = { ...prev };
                    delete next.confirmation;
                    return next;
                  });
                }
              }}
              autoComplete="off"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              className="settings-field-input"
              aria-invalid={fieldErrors.confirmation ? "true" : undefined}
              aria-describedby={
                fieldErrors.confirmation
                  ? "delete-account-confirmation-error"
                  : undefined
              }
              disabled={mutation.isPending}
            />
            {fieldErrors.confirmation ? (
              <p
                id="delete-account-confirmation-error"
                className="settings-field-error"
                role="alert"
              >
                {fieldErrors.confirmation}
              </p>
            ) : null}
          </div>

          {fieldErrors._generic ? (
            <p className="settings-field-error" role="alert">
              {fieldErrors._generic}
            </p>
          ) : null}

          <div className="confirm-dialog-actions">
            <button
              type="button"
              className="btn-ghost"
              onClick={onClose}
              disabled={mutation.isPending}
            >
              Cancel
            </button>
            <button
              type="submit"
              className="btn-danger"
              disabled={submitDisabled}
            >
              {mutation.isPending
                ? "Sending..."
                : "Send confirmation email"}
            </button>
          </div>
        </form>
      </div>
    </div>,
    document.body
  );
}
