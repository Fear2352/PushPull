"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { createPortal } from "react-dom";
import { useMutation } from "@tanstack/react-query";
import { toast } from "sonner";
import axios from "axios";
import { useAuth } from "@/lib/context/AuthContext";
import { disable2fa, regenerate2faRecoveryCodes } from "@/lib/api/auth";
import type { User } from "@/lib/types";

const RECOVERY_CODES_STORAGE_KEY = "pp_2fa_recovery_codes";

/**
 * Settings panel for the user's TOTP 2FA enrolment.
 *
 * Renders one of two states:
 *   - Not confirmed → CTA `<Link>` to `/settings/account/2fa-setup`.
 *   - Confirmed → status + Disable button (password-gated dialog) +
 *     Regenerate-recovery-codes button (password-gated dialog).
 *
 * The two dialogs share a single password-only shape and reuse the
 * `confirm-dialog-*` classes already used by `LogoutOthersDialog`. They
 * render via a portal so they escape any clipping ancestor.
 *
 * Two-Factor Auth Phase C (2026-04-25).
 */
export function TwoFactorSection() {
  const { user, updateUser } = useAuth();
  const enabled = user?.two_factor_confirmed ?? false;

  const [showDisableDialog, setShowDisableDialog] = useState(false);
  const [showRegenerateDialog, setShowRegenerateDialog] = useState(false);

  if (!user) return null;

  return (
    <div className="settings-section">
      <h2 className="settings-section-title">Authenticator app</h2>
      <p className="settings-section-description">
        {enabled
          ? "Active — every sign-in requires a 6-digit code from your authenticator app or a one-time recovery code."
          : "Use Google Authenticator, 1Password, Authy, or any TOTP-compatible app for a stronger second factor."}
      </p>

      {!enabled ? (
        <div className="settings-form-actions">
          <Link href="/settings/account/2fa-setup" className="btn-primary">
            Set up authenticator
          </Link>
        </div>
      ) : (
        <div className="settings-form-actions" style={{ gap: 12, flexWrap: "wrap" }}>
          <button
            type="button"
            className="btn-secondary"
            onClick={() => setShowRegenerateDialog(true)}
          >
            Regenerate recovery codes
          </button>
          <button
            type="button"
            className="btn-danger"
            onClick={() => setShowDisableDialog(true)}
          >
            Disable authenticator
          </button>
        </div>
      )}

      {showDisableDialog && (
        <Disable2faDialog
          onClose={() => setShowDisableDialog(false)}
          onSuccess={(refreshedUser) => {
            updateUser(refreshedUser);
            setShowDisableDialog(false);
          }}
        />
      )}

      {showRegenerateDialog && (
        <RegenerateCodesDialog
          onClose={() => setShowRegenerateDialog(false)}
        />
      )}
    </div>
  );
}

interface PasswordDialogProps {
  title: string;
  message: string;
  confirmLabel: string;
  confirmPendingLabel: string;
  confirmClass: string;
  onClose: () => void;
  onSubmit: (password: string) => void;
  pending: boolean;
  error: string | null;
}

/**
 * Shared password-only confirmation dialog. Mirrors the structure of
 * `LogoutOthersDialog` so the two destructive 2FA actions feel like
 * the same primitive.
 */
function PasswordDialog({
  title,
  message,
  confirmLabel,
  confirmPendingLabel,
  confirmClass,
  onClose,
  onSubmit,
  pending,
  error,
}: PasswordDialogProps) {
  const [password, setPassword] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);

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

  const handleSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (pending || password.length === 0) return;
    onSubmit(password);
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
        className="confirm-dialog"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="twofactor-dialog-title"
        aria-describedby="twofactor-dialog-message"
      >
        <h2 id="twofactor-dialog-title" className="confirm-dialog-title">
          {title}
        </h2>
        <p id="twofactor-dialog-message" className="confirm-dialog-message">
          {message}
        </p>
        <form onSubmit={handleSubmit} className="logout-others-form" noValidate>
          <label
            htmlFor="twofactor-dialog-password"
            className="settings-field-label"
          >
            Current password
          </label>
          <input
            ref={inputRef}
            id="twofactor-dialog-password"
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete="current-password"
            className="settings-field-input"
            disabled={pending}
            aria-invalid={error ? "true" : undefined}
            aria-describedby={error ? "twofactor-dialog-error" : undefined}
          />
          {error ? (
            <p
              id="twofactor-dialog-error"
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
              disabled={pending}
            >
              Cancel
            </button>
            <button
              type="submit"
              className={confirmClass}
              disabled={pending || password.length === 0}
            >
              {pending ? confirmPendingLabel : confirmLabel}
            </button>
          </div>
        </form>
      </div>
    </div>,
    document.body,
  );
}

interface Disable2faDialogProps {
  onClose: () => void;
  onSuccess: (user: User) => void;
}

function Disable2faDialog({ onClose, onSuccess }: Disable2faDialogProps) {
  const [error, setError] = useState<string | null>(null);

  const mutation = useMutation({
    mutationFn: (password: string) => disable2fa({ password }),
    onSuccess: (res) => {
      toast.success("Two-factor authentication disabled.");
      onSuccess(res.data.data);
    },
    onError: (err) => {
      if (axios.isAxiosError(err) && err.response?.status === 422) {
        const errors = err.response.data?.errors as
          | Record<string, string[]>
          | undefined;
        setError(
          errors?.password?.[0] ?? "Could not disable two-factor authentication.",
        );
      } else {
        setError("Could not disable two-factor authentication. Try again.");
      }
    },
  });

  return (
    <PasswordDialog
      title="Disable authenticator?"
      message="Confirm your password to disable two-factor authentication. This will also delete every remaining recovery code."
      confirmLabel="Disable"
      confirmPendingLabel="Disabling..."
      confirmClass="btn-danger"
      onClose={onClose}
      onSubmit={(password) => {
        setError(null);
        mutation.mutate(password);
      }}
      pending={mutation.isPending}
      error={error}
    />
  );
}

interface RegenerateCodesDialogProps {
  onClose: () => void;
}

function RegenerateCodesDialog({ onClose }: RegenerateCodesDialogProps) {
  const [error, setError] = useState<string | null>(null);

  const mutation = useMutation({
    mutationFn: (password: string) => regenerate2faRecoveryCodes({ password }),
    onSuccess: (res) => {
      try {
        sessionStorage.setItem(
          RECOVERY_CODES_STORAGE_KEY,
          JSON.stringify({ codes: res.data.recovery_codes }),
        );
      } catch {
        toast.success(
          "Recovery codes regenerated, but storage is disabled — codes could not be displayed.",
        );
        onClose();
        return;
      }
      onClose();
      window.location.href = "/settings/account/2fa-recovery-codes";
    },
    onError: (err) => {
      if (axios.isAxiosError(err) && err.response?.status === 422) {
        const errors = err.response.data?.errors as
          | Record<string, string[]>
          | undefined;
        setError(
          errors?.password?.[0] ?? "Could not regenerate recovery codes.",
        );
      } else {
        setError("Could not regenerate recovery codes. Try again.");
      }
    },
  });

  return (
    <PasswordDialog
      title="Regenerate recovery codes?"
      message="Confirm your password to generate 8 fresh recovery codes. Your existing codes will stop working immediately."
      confirmLabel="Generate new codes"
      confirmPendingLabel="Generating..."
      confirmClass="btn-primary"
      onClose={onClose}
      onSubmit={(password) => {
        setError(null);
        mutation.mutate(password);
      }}
      pending={mutation.isPending}
      error={error}
    />
  );
}
