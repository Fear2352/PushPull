"use client";

import { useState } from "react";
import Link from "next/link";
import axios from "axios";
import { toast } from "sonner";
import { BackLink } from "@/components/ui/BackLink";
import { requestPasswordReset } from "@/lib/api/passwordReset";
import { extractErrorMessage } from "@/lib/api/apiConfig";
import { useRateLimitCountdown } from "@/lib/hooks/useRateLimitCountdown";
import type { ApiError, ValidationErrors } from "@/lib/types";

// Generic success copy — the backend returns 204 regardless of whether
// the email matches a real account, so the UI must echo that same
// generic surface. Never branch on "found" vs "not found" here.
const GENERIC_SUCCESS_MESSAGE =
  "If that email exists, a reset link has been sent. Check your inbox.";

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<ValidationErrors>({});
  const [submitted, setSubmitted] = useState(false);
  const cooldown = useRateLimitCountdown();
  const blocked = cooldown > 0;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting || blocked) return;
    setFieldErrors({});
    setSubmitting(true);

    try {
      await requestPasswordReset({ email });
      setSubmitted(true);
    } catch (err: unknown) {
      if (axios.isAxiosError(err)) {
        const status = err.response?.status;
        const data = err.response?.data as ApiError | undefined;
        if (status === 422 && data?.errors) {
          setFieldErrors(data.errors);
        } else if (status === 429) {
          toast.error(
            data?.message ??
              "Too many reset attempts. Please wait a moment and try again."
          );
        } else {
          toast.error(extractErrorMessage(err));
        }
      } else {
        toast.error(extractErrorMessage(err));
      }
    } finally {
      setSubmitting(false);
    }
  };

  if (submitted) {
    return (
      <div className="auth-page">
        <div className="auth-card">
          <div className="auth-header">
            <div className="auth-eyebrow">Check your inbox</div>
            <h1 className="auth-title">EMAIL SENT.</h1>
            <p className="auth-subtitle">{GENERIC_SUCCESS_MESSAGE}</p>
          </div>

          <p
            style={{
              fontSize: "13px",
              color: "var(--text-muted)",
              lineHeight: "1.5",
            }}
          >
            The link is valid for 60 minutes. If you don&apos;t see the email
            within a few minutes, check your spam folder.
          </p>

          <div className="auth-footer">
            <BackLink href="/login" label="sign in" />
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="auth-page">
      <div className="auth-card">
        <div className="auth-header">
          <div className="auth-eyebrow">Forgot your password?</div>
          <h1 className="auth-title">RESET IT.</h1>
          <p className="auth-subtitle">
            Enter the email on your account and we&apos;ll send you a link to
            set a new password.
          </p>
        </div>

        <form className="auth-form" onSubmit={handleSubmit} noValidate>
          <div className="form-field">
            <label htmlFor="email" className="form-label">
              Email
            </label>
            <input
              id="email"
              name="email"
              type="email"
              className="form-input"
              placeholder="you@example.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
              autoComplete="email"
              aria-invalid={fieldErrors.email ? "true" : undefined}
              aria-describedby={fieldErrors.email ? "email-error" : undefined}
            />
            {fieldErrors.email && (
              <p id="email-error" className="field-error">
                {fieldErrors.email[0]}
              </p>
            )}
          </div>

          <button
            type="submit"
            disabled={submitting || blocked}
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
                ? "Sending..."
                : "Send Reset Link"}
          </button>
        </form>

        <div className="auth-footer">
          Remember it? <Link href="/login">Sign in</Link>
        </div>
      </div>
    </div>
  );
}
