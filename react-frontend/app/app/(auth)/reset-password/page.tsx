"use client";

import { Suspense, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import axios from "axios";
import { toast } from "sonner";
import { BackLink } from "@/components/ui/BackLink";
import { resetPassword } from "@/lib/api/passwordReset";
import { extractErrorMessage } from "@/lib/api/apiConfig";
import { useAuth } from "@/lib/context/AuthContext";
import { useRateLimitCountdown } from "@/lib/hooks/useRateLimitCountdown";
import type { ApiError, User, ValidationErrors } from "@/lib/types";

const PASSWORD_MIN = 8;

function ResetPasswordInner() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { updateUser } = useAuth();

  const token = searchParams.get("token") ?? "";
  const emailFromQuery = searchParams.get("email") ?? "";

  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<ValidationErrors>({});
  const cooldown = useRateLimitCountdown();
  const blocked = cooldown > 0;

  const linkMissing = token === "" || emailFromQuery === "";

  const validateClient = (): ValidationErrors | null => {
    const errors: ValidationErrors = {};
    if (password.length < PASSWORD_MIN) {
      errors.password = [`Password must be at least ${PASSWORD_MIN} characters.`];
    }
    if (password !== confirmPassword) {
      errors.password_confirmation = ["Passwords do not match."];
    }
    return Object.keys(errors).length > 0 ? errors : null;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting || blocked) return;

    const clientErrors = validateClient();
    if (clientErrors) {
      setFieldErrors(clientErrors);
      return;
    }

    setFieldErrors({});
    setSubmitting(true);

    try {
      const response = await resetPassword({
        email: emailFromQuery,
        token,
        password,
        password_confirmation: confirmPassword,
      });
      // Backend regenerates the session on success — the response
      // carries a fresh cookie. Hydrate the in-memory AuthContext so
      // the next navigation skips the `/auth/user` round-trip.
      const user = (response.data as { data: User }).data;
      updateUser(user);
      toast.success("Password reset — you are signed in.");
      // Unverified users still need to verify before they reach /dashboard.
      if (user.email_verified_at === null) {
        router.replace("/verify-email");
      } else {
        router.replace("/dashboard");
      }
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
      setSubmitting(false);
    }
  };

  if (linkMissing) {
    return (
      <div className="auth-page">
        <div className="auth-card">
          <div className="auth-header">
            <div className="auth-eyebrow">Invalid reset link</div>
            <h1 className="auth-title">LINK BROKEN.</h1>
            <p className="auth-subtitle">
              The reset link is missing the token or email. Request a fresh
              link from the forgot-password page.
            </p>
          </div>

          <div className="auth-footer">
            <Link href="/forgot-password">Request a new link</Link>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="auth-page">
      <div className="auth-card">
        <div className="auth-header">
          <div className="auth-eyebrow">Reset password</div>
          <h1 className="auth-title">SET A NEW ONE.</h1>
          <p className="auth-subtitle">
            Resetting for{" "}
            <span style={{ color: "var(--text)" }}>{emailFromQuery}</span>.
          </p>
        </div>

        <form className="auth-form" onSubmit={handleSubmit} noValidate>
          <div className="form-field">
            <label htmlFor="password" className="form-label">
              New password
            </label>
            <input
              id="password"
              name="password"
              type="password"
              className="form-input"
              placeholder="Min. 8 characters"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
              minLength={PASSWORD_MIN}
              autoComplete="new-password"
              aria-invalid={fieldErrors.password ? "true" : undefined}
              aria-describedby={
                fieldErrors.password ? "password-error" : undefined
              }
            />
            {fieldErrors.password && (
              <p id="password-error" className="field-error">
                {fieldErrors.password[0]}
              </p>
            )}
          </div>

          <div className="form-field">
            <label htmlFor="password_confirmation" className="form-label">
              Confirm new password
            </label>
            <input
              id="password_confirmation"
              name="password_confirmation"
              type="password"
              className="form-input"
              placeholder="••••••••"
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              required
              minLength={PASSWORD_MIN}
              autoComplete="new-password"
              aria-invalid={
                fieldErrors.password_confirmation ? "true" : undefined
              }
              aria-describedby={
                fieldErrors.password_confirmation
                  ? "password_confirmation-error"
                  : undefined
              }
            />
            {fieldErrors.password_confirmation && (
              <p id="password_confirmation-error" className="field-error">
                {fieldErrors.password_confirmation[0]}
              </p>
            )}
          </div>

          {/* Bad / expired tokens surface on `errors.email`; the field
              itself is hidden (email comes from the query string) so
              we render the error here too. */}
          {fieldErrors.email && (
            <p className="field-error" role="alert">
              {fieldErrors.email[0]}
            </p>
          )}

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
                ? "Resetting..."
                : "Reset Password"}
          </button>
        </form>

        <div className="auth-footer">
          <BackLink href="/login" label="sign in" />
        </div>
      </div>
    </div>
  );
}

function ResetPasswordFallback() {
  return (
    <div className="auth-page">
      <div className="auth-card">
        <div className="auth-header">
          <div className="auth-eyebrow">Reset password</div>
          <h1 className="auth-title">LOADING.</h1>
        </div>
      </div>
    </div>
  );
}

export default function ResetPasswordPage() {
  // `useSearchParams` needs a Suspense boundary for static prerender.
  return (
    <Suspense fallback={<ResetPasswordFallback />}>
      <ResetPasswordInner />
    </Suspense>
  );
}
