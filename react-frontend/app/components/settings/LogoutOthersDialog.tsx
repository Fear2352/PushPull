"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useMutation } from "@tanstack/react-query";
import { toast } from "sonner";
import axios from "axios";
import { logoutOtherDevices } from "@/lib/api/auth";

/**
 * Password-confirmation modal for the "Logout from all devices" action.
 *
 * Built as a dedicated component (not a generic ConfirmDialog with a child
 * slot) because the body needs a real form with a password input, validation,
 * and inline 422 error handling — patterns the generic dialog doesn't cover.
 *
 * Behavior:
 * - Renders into a portal so it escapes any clipping ancestor.
 * - Locks body scroll while open.
 * - Closes on Escape, on backdrop click, and on Cancel.
 * - On submit, calls `POST /auth/logout-others` with the password.
 * - 422 (wrong password): renders the field error inline.
 * - 200: closes the dialog and shows a success toast.
 */
export function LogoutOthersDialog({ onClose }: { onClose: () => void }) {
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);

  const mutation = useMutation({
    mutationFn: (pwd: string) => logoutOtherDevices({ password: pwd }),
    onSuccess: () => {
      toast.success("Signed out of all other devices.");
      onClose();
    },
    onError: (err) => {
      if (axios.isAxiosError(err) && err.response?.status === 422) {
        const message =
          (err.response.data?.message as string | undefined) ??
          (err.response.data?.errors?.password?.[0] as string | undefined) ??
          "The provided password is incorrect.";
        setError(message);
        return;
      }
      // Other failures fall through to the global MutationCache toast.
      setError("Something went wrong. Please try again.");
    },
  });

  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", handleKey);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    inputRef.current?.focus();
    const previouslyFocused = document.activeElement as HTMLElement | null;
    return () => {
      document.removeEventListener("keydown", handleKey);
      document.body.style.overflow = previousOverflow;
      previouslyFocused?.focus?.();
    };
  }, [onClose]);

  if (typeof document === "undefined") return null;

  const onSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (mutation.isPending) return;
    if (password.length === 0) {
      setError("Password is required.");
      return;
    }
    setError(null);
    mutation.mutate(password);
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
        className="confirm-dialog"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="logout-others-title"
        aria-describedby="logout-others-message"
      >
        <h2 id="logout-others-title" className="confirm-dialog-title">
          Logout from all devices
        </h2>
        <p id="logout-others-message" className="confirm-dialog-message">
          This signs you out of every other device. Confirm with your password
          to continue.
        </p>
        <form onSubmit={onSubmit} className="logout-others-form" noValidate>
          <label
            htmlFor="logout-others-password"
            className="settings-field-label"
          >
            Password
          </label>
          <input
            ref={inputRef}
            id="logout-others-password"
            type="password"
            value={password}
            onChange={(e) => {
              setPassword(e.target.value);
              if (error) setError(null);
            }}
            autoComplete="current-password"
            className="settings-field-input"
            aria-invalid={error ? "true" : undefined}
            aria-describedby={error ? "logout-others-error" : undefined}
            disabled={mutation.isPending}
          />
          {error ? (
            <p
              id="logout-others-error"
              className="settings-field-error"
              role="alert"
            >
              {error}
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
              disabled={mutation.isPending}
            >
              {mutation.isPending ? "Signing out..." : "Sign out everywhere"}
            </button>
          </div>
        </form>
      </div>
    </div>,
    document.body
  );
}
