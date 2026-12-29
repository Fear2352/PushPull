"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import axios from "axios";
import { toast } from "sonner";
import { useAuth } from "@/lib/context/AuthContext";
import { resendLoginOtp } from "@/lib/api/auth";
import { useRateLimitCountdown } from "@/lib/hooks/useRateLimitCountdown";
import type { ApiError, ValidationErrors } from "@/lib/types";

const SESSION_KEY = "pp_login_otp";
const RESEND_COOLDOWN_SECONDS = 60;

interface StashedLoginOtp {
  email: string;
  maskedEmail: string;
}

function readStash(): StashedLoginOtp | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = sessionStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StashedLoginOtp>;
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
 * Email-OTP code entry page (`/login/otp`).
 *
 * Reachable only after `POST /auth/login` returned `email_otp_required`.
 * The login page stashes `{email, maskedEmail}` in sessionStorage; this
 * page reads it on mount, prompts for the 6-digit code, and submits to
 * `/auth/login/otp-verify`. On success: cookie is live, in-memory user
 * is set, redirect to /dashboard. On 422: inline error.
 *
 * Falls back to `/login` if there's no stashed email (e.g. the user
 * navigated here directly or the tab/storage was cleared).
 *
 * Two-Factor Auth Phase B (2026-04-25).
 */
export default function LoginOtpPage() {
  const router = useRouter();
  const { user, loading: authLoading, verifyLoginOtp } = useAuth();

  const [stash, setStash] = useState<StashedLoginOtp | null>(null);
  const [code, setCode] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [resending, setResending] = useState(false);
  const [resendUntil, setResendUntil] = useState<number>(0);
  const [fieldErrors, setFieldErrors] = useState<ValidationErrors>({});

  const cooldown = useRateLimitCountdown();
  const blocked = cooldown > 0;

  useEffect(() => {
    setStash(readStash());
  }, []);

  // If we land here with an active session, route the user away.
  useEffect(() => {
    if (authLoading || user === null) return;
    if (user.email_verified_at === null) {
      router.replace("/verify-email");
    } else {
      router.replace("/dashboard");
    }
  }, [authLoading, user, router]);

  // No stash + no session → bounce back to /login. The user got here
  // by accident (deep-link, refresh in a new tab, etc).
  useEffect(() => {
    if (authLoading) return;
    if (user !== null) return;
    if (stash === null && typeof window !== "undefined") {
      router.replace("/login");
    }
  }, [authLoading, user, stash, router]);

  // Resend cooldown ticker.
  const [, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (resendUntil <= Date.now()) return;
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [resendUntil]);

  const remainingResend = Math.max(
    0,
    Math.ceil((resendUntil - Date.now()) / 1000),
  );

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting || blocked || stash === null) return;
    setFieldErrors({});

    if (code.length !== 6 || !/^\d{6}$/.test(code)) {
      setFieldErrors({ code: ["Enter the 6-digit code from your email."] });
      return;
    }

    setSubmitting(true);
    try {
      await verifyLoginOtp(stash.email, code);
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

  const handleResend = async () => {
    if (resending || stash === null) return;
    if (remainingResend > 0) return;
    setResending(true);
    try {
      await resendLoginOtp({ email: stash.email });
      toast.success("A new code is on the way.");
      setResendUntil(Date.now() + RESEND_COOLDOWN_SECONDS * 1000);
    } catch (err) {
      const message =
        axios.isAxiosError(err) && err.response?.status === 429
          ? "Please wait a moment before requesting another code."
          : "Could not resend the code. Try again.";
      toast.error(message);
    } finally {
      setResending(false);
    }
  };

  const handleCancel = () => {
    clearStash();
    router.replace("/login");
  };

  return (
    <div className="auth-page">
      <div className="auth-card">
        <div className="auth-header">
          <div className="auth-eyebrow">Two-factor</div>
          <h1 className="auth-title">CHECK YOUR EMAIL.</h1>
          <p className="auth-subtitle">
            {stash
              ? `Enter the 6-digit code we sent to ${stash.maskedEmail}.`
              : "Enter the 6-digit code we sent to your email."}{" "}
            The code expires in 10 minutes.
          </p>
        </div>

        <form className="auth-form" onSubmit={handleSubmit} noValidate>
          <div className="form-field">
            <label htmlFor="otp-code" className="form-label">
              Login code
            </label>
            <input
              id="otp-code"
              name="code"
              type="text"
              inputMode="numeric"
              autoComplete="one-time-code"
              pattern="\d{6}"
              maxLength={6}
              minLength={6}
              className="form-input"
              placeholder="123456"
              value={code}
              onChange={(e) => {
                const next = e.target.value.replace(/\D/g, "").slice(0, 6);
                setCode(next);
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
              className="auth-inline-link auth-otp-resend"
              onClick={handleResend}
              disabled={
                resending || remainingResend > 0 || stash === null
              }
            >
              {remainingResend > 0
                ? `Resend code in ${remainingResend}s`
                : resending
                  ? "Sending..."
                  : "Resend code"}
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
          Trouble receiving codes?{" "}
          <Link href="/forgot-password">Reset your password</Link>
        </div>
      </div>
    </div>
  );
}
