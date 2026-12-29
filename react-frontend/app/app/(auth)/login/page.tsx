"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import axios from "axios";
import { toast } from "sonner";
import { useAuth } from "@/lib/context/AuthContext";
import { extractErrorMessage } from "@/lib/api/apiConfig";
import { useRateLimitCountdown } from "@/lib/hooks/useRateLimitCountdown";
import type { ApiError, ValidationErrors } from "@/lib/types";

export default function LoginPage() {
  const router = useRouter();
  const { login, user, loading: authLoading } = useAuth();

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<ValidationErrors>({});
  const cooldown = useRateLimitCountdown();
  const blocked = cooldown > 0;

  // If a session is already restored, send the user where they belong.
  // The (app) route group's RequireAuth would do this on its own, but the
  // login page lives outside that group so we redirect manually.
  useEffect(() => {
    if (authLoading) return;
    if (user === null) return;
    if (user.email_verified_at === null) {
      router.replace("/verify-email");
    } else {
      router.replace("/dashboard");
    }
  }, [authLoading, user, router]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting || blocked) return;
    setFieldErrors({});
    setSubmitting(true);

    try {
      const next = await login(email, password);
      if (
        next.kind === "email_otp_required" ||
        next.kind === "totp_required"
      ) {
        // Stash the raw + masked email in sessionStorage. We can't put
        // the email in the URL because it would leak through the
        // browser history; sessionStorage is tab-scoped and clears on
        // close. The code-entry page reads it on mount and clears it
        // on successful verify (or on Cancel).
        const storageKey =
          next.kind === "totp_required" ? "pp_login_totp" : "pp_login_otp";
        try {
          sessionStorage.setItem(
            storageKey,
            JSON.stringify({ email, maskedEmail: next.maskedEmail })
          );
        } catch {
          // SessionStorage may be disabled (private mode, certain browsers).
          // Fall through — the code-entry page will fall back to a manual
          // email re-entry prompt rather than crashing.
        }
        router.replace(
          next.kind === "totp_required" ? "/login/2fa" : "/login/otp",
        );
        return;
      }
      const user = next.user;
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
        } else if (status === 401) {
          toast.error(data?.message ?? "Invalid email or password.");
        } else if (status === 429) {
          toast.error(
            data?.message ??
              "Too many login attempts. Please wait a moment and try again."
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

  return (
    <div className="auth-page">
      <div className="auth-card">
        <div className="auth-header">
          <div className="auth-eyebrow">Welcome back</div>
          <h1 className="auth-title">SIGN IN.</h1>
          <p className="auth-subtitle">
            Enter your credentials to access your account.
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

          <div className="form-field">
            <label htmlFor="password" className="form-label">
              Password
            </label>
            <input
              id="password"
              name="password"
              type="password"
              className="form-input"
              placeholder="••••••••"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
              autoComplete="current-password"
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
            <div
              style={{
                textAlign: "right",
                fontSize: "13px",
                marginTop: "4px",
              }}
            >
              <Link href="/forgot-password" className="auth-inline-link">
                Forgot password?
              </Link>
            </div>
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
                ? "Signing in..."
                : "Sign In"}
          </button>
        </form>

        <div className="auth-footer">
          Don&apos;t have an account?{" "}
          <Link href="/register">Create one free</Link>
        </div>
      </div>
    </div>
  );
}
