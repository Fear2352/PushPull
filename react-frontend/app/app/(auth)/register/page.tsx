"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import axios from "axios";
import { toast } from "sonner";
import { Checkbox } from "@/components/ui/Checkbox";
import { useAuth } from "@/lib/context/AuthContext";
import { extractErrorMessage } from "@/lib/api/apiConfig";
import { useRateLimitCountdown } from "@/lib/hooks/useRateLimitCountdown";
import type { ApiError, ValidationErrors } from "@/lib/types";

const PASSWORD_MIN = 8;

export default function RegisterPage() {
  const router = useRouter();
  const { register, user, loading: authLoading } = useAuth();

  const [username, setUsername] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [termsAccepted, setTermsAccepted] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<ValidationErrors>({});
  const cooldown = useRateLimitCountdown();
  const blocked = cooldown > 0;

  // Already-authenticated visitors are bounced into the app rather than
  // shown a meaningless registration form.
  useEffect(() => {
    if (authLoading) return;
    if (user === null) return;
    if (user.email_verified_at === null) {
      router.replace("/verify-email");
    } else {
      router.replace("/dashboard");
    }
  }, [authLoading, user, router]);

  const validateClient = (): ValidationErrors | null => {
    const errors: ValidationErrors = {};
    if (username.trim().length === 0) {
      errors.username = ["Username is required."];
    }
    if (email.trim().length === 0) {
      errors.email = ["Email is required."];
    }
    if (password.length < PASSWORD_MIN) {
      errors.password = [`Password must be at least ${PASSWORD_MIN} characters.`];
    }
    if (password !== confirmPassword) {
      errors.password_confirmation = ["Passwords do not match."];
    }
    if (!termsAccepted) {
      errors.terms_accepted = [
        "You must accept the Terms of Service to create an account.",
      ];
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
      await register(username, email, password, confirmPassword, termsAccepted);
      // New accounts are always unverified — the API returns
      // `email_verified_at: null` initially. Send them straight to the gate.
      router.replace("/verify-email");
    } catch (err: unknown) {
      if (axios.isAxiosError(err)) {
        const status = err.response?.status;
        const data = err.response?.data as ApiError | undefined;
        if (status === 422 && data?.errors) {
          setFieldErrors(data.errors);
        } else if (status === 429) {
          toast.error(
            data?.message ??
              "Too many registration attempts. Please wait a moment and try again."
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
          <h1 className="auth-title">
            CREATE
            <br />
            ACCOUNT.
          </h1>
          <p className="auth-subtitle">
            Start tracking your workouts in minutes.
          </p>
        </div>

        <form className="auth-form" onSubmit={handleSubmit} noValidate>
          <div className="form-field">
            <label htmlFor="username" className="form-label">
              Username
            </label>
            <input
              id="username"
              name="username"
              type="text"
              className="form-input"
              placeholder="alex_lifts"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              required
              autoComplete="username"
              aria-invalid={fieldErrors.username ? "true" : undefined}
              aria-describedby={
                fieldErrors.username ? "username-error" : undefined
              }
            />
            {fieldErrors.username && (
              <p id="username-error" className="field-error">
                {fieldErrors.username[0]}
              </p>
            )}
          </div>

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
              Confirm Password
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

          <div className="form-field">
            <label className="form-checkbox" htmlFor="terms_accepted">
              <Checkbox
                id="terms_accepted"
                name="terms_accepted"
                checked={termsAccepted}
                onChange={(e) => setTermsAccepted(e.target.checked)}
                required
                aria-invalid={
                  fieldErrors.terms_accepted ? "true" : undefined
                }
                aria-describedby={
                  fieldErrors.terms_accepted
                    ? "terms_accepted-error"
                    : undefined
                }
              />
              <span>
                I accept the{" "}
                <Link
                  href="/terms"
                  className="auth-inline-link"
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Terms of Service
                </Link>{" "}
                (including the cookie policy).
              </span>
            </label>
            {fieldErrors.terms_accepted && (
              <p id="terms_accepted-error" className="field-error">
                {fieldErrors.terms_accepted[0]}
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
                ? "Creating account..."
                : "Create Free Account"}
          </button>
        </form>

        <div className="auth-footer">
          Already have an account? <Link href="/login">Sign in</Link>
        </div>
      </div>
    </div>
  );
}
