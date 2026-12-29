"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import axios from "axios";
import { toast } from "sonner";
import { useAuth } from "@/lib/context/AuthContext";
import { useRateLimitCountdown } from "@/lib/hooks/useRateLimitCountdown";
import type { ApiError, ValidationErrors } from "@/lib/types";

const SESSION_KEY = "pp_login_totp";

type Mode = "totp" | "recovery";

interface StashedLogin2fa {
  email: string;
  maskedEmail: string;
}

function readStash(): StashedLogin2fa | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = sessionStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StashedLogin2fa>;
    if (
      typeof parsed.email !== "string" ||
      typeof parsed.maskedEmail !== "string"
    ) {
      return null;
    }
    return { email: parsed.email, maskedEmail: parsed.maskedEmail };
  } catch {
    return null;
  }
}

function clearStash(): void {
  if (typeof window === "undefined") return;
  try {
    sessionStorage.removeItem(SESSION_KEY);
  } catch {
    // Ignore — best-effort cleanup.
  }
}

/**
 * TOTP / recovery-code entry page (`/login/2fa`).
 *
 * Reachable only after `POST /auth/login` returned `totp_required`. The
 * login page stashes `{email, maskedEmail}` in sessionStorage; this
 * page reads it on mount, prompts for either a 6-digit TOTP code or a
 * 10-character recovery code, and submits to `/auth/login/2fa-verify`.
 *
 * Two modes share one input:
 *   - `totp` — `\d{6}`, autocomplete="one-time-code", numeric keyboard.
 *   - `recovery` — `[A-Za-z0-9]{10}`, alphabetic-friendly keyboard, no
 *     autocomplete (browsers don't fill recovery codes).
 *
 * Two-Factor Auth Phase C (2026-04-25).
 */
export default function Login2faPage() {
  const router = useRouter();
  const { user, loading: authLoading, verifyLogin2fa } = useAuth();

  // Lazy initial state — `readStash` is SSR-safe (returns null if
  // `window` is undefined). Reading at construction avoids the
  // `react-hooks/set-state-in-effect` rule and matches the React 19
  // guidance to set state during render rather than in an effect.
  const [stash] = useState<StashedLogin2fa | null>(() => readStash());
  const [mode, setMode] = useState<Mode>("totp");
  const [code, setCode] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<ValidationErrors>({});

  const cooldown = useRateLimitCountdown();
  const blocked = cooldown > 0;

  // Active session → bounce.
  useEffect(() => {
    if (authLoading || user === null) return;
    if (user.email_verified_at === null) {
      router.replace("/verify-email");
    } else {
      router.replace("/dashboard");
    }
  }, [authLoading, user, router]);

  // No stash + no session → bounce back to /login.
  useEffect(() => {
    if (authLoading) return;
    if (user !== null) return;
    if (stash === null && typeof window !== "undefined") {
      router.replace("/login");
    }
  }, [authLoading, user, stash, router]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting || blocked || stash === null) return;
    setFieldErrors({});

    if (mode === "totp" && !/^\d{6}$/.test(code)) {
      setFieldErrors({
        code: ["Enter the 6-digit code from your authenticator app."],
      });
      return;
    }
    if (mode === "recovery" && !/^[A-Za-z0-9]{10}$/.test(code)) {
      setFieldErrors({
        code: ["Enter the 10-character recovery code."],
      });
      return;
    }

    setSubmitting(true);
    try {
      await verifyLogin2fa(stash.email, code);
      clearStash();
      // useEffect on `user` will route to /dashboard or /verify-email.
    } catch (err) {
      if (axios.isAxiosError(err)) {
        const status = err.response?.status;
        const data = err.response?.data as ApiError | undefined;
        if (status === 422 && data?.errors) {
          setFieldErrors(data.errors);
        } else if (status === 429) {
          toast.error(
            data?.message ??
              "Too many attempts. Please wait a moment and try again.",
          );
        } else {
          toast.error(data?.message ?? "Could not verify the code.");
        }
      } else {
        toast.error("Could not verify the code.");
      }
      setSubmitting(false);
    }
  };

  const handleSwitchMode = () => {
    setMode((prev) => (prev === "totp" ? "recovery" : "totp"));
    setCode("");
    setFieldErrors({});
  };

  const handleCancel = () => {
    clearStash();
    router.replace("/login");
  };

  const isTotp = mode === "totp";

  return (
    <div className="auth-page">
      <div className="auth-card">
        <div className="auth-header">
          <div className="auth-eyebrow">Two-factor</div>
          <h1 className="auth-title">VERIFY IT&apos;S YOU.</h1>
          <p className="auth-subtitle">
            {isTotp
              ? "Enter the 6-digit code from your authenticator app."
              : "Enter one of the recovery codes you saved when enabling 2FA."}
          </p>
        </div>

        <form className="auth-form" onSubmit={handleSubmit} noValidate>
          <div className="form-field">
            <label htmlFor="totp-code" className="form-label">
              {isTotp ? "Authenticator code" : "Recovery code"}
            </label>
            <input
              id="totp-code"
              name="code"
              type="text"
              inputMode={isTotp ? "numeric" : "text"}
              autoComplete={isTotp ? "one-time-code" : "off"}
              pattern={isTotp ? "\\d{6}" : "[A-Za-z0-9]{10}"}
              maxLength={isTotp ? 6 : 10}
              minLength={isTotp ? 6 : 10}
              className="form-input"
              placeholder={isTotp ? "123456" : "abc123XYZ0"}
              value={code}
              onChange={(e) => {
                const cleaned = isTotp
                  ? e.target.value.replace(/\D/g, "").slice(0, 6)
                  : e.target.value.replace(/[^A-Za-z0-9]/g, "").slice(0, 10);
                setCode(cleaned);
              }}
              required
              aria-invalid={fieldErrors.code ? "true" : undefined}
              aria-describedby={fieldErrors.code ? "code-error" : undefined}
            />
            {fieldErrors.code && (
              <p id="code-error" className="field-error">
                {fieldErrors.code[0]}
              </p>
            )}
          </div>

          <button
            type="submit"
            disabled={submitting || blocked || stash === null}
            className="btn-primary"
            style={{
              width: "100%",
              justifyContent: "center",
              marginTop: "4px",
            }}
          >
            {blocked
              ? `Try again in ${cooldown}s`
              : submitting
                ? "Verifying..."
                : "Verify"}
          </button>

          <div className="auth-otp-actions">
            <button
              type="button"
              className="auth-inline-link"
              onClick={handleSwitchMode}
            >
              {isTotp
                ? "Lost your authenticator? Use a recovery code"
                : "Back to authenticator code"}
            </button>
            <button
              type="button"
              className="auth-inline-link"
              onClick={handleCancel}
            >
              Cancel
            </button>
          </div>
        </form>

        <div className="auth-footer">
          Trouble signing in?{" "}
          <Link href="/forgot-password">Reset your password</Link>
        </div>
      </div>
    </div>
  );
}
