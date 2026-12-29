"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import axios from "axios";
import { toast } from "sonner";
import { Mail } from "lucide-react";
import { useAuth } from "@/lib/context/AuthContext";
import { resendVerificationEmail } from "@/lib/api/auth";
import { extractErrorMessage } from "@/lib/api/apiConfig";
import type { ApiError } from "@/lib/types";

/**
 * Hard-gate page for unverified accounts. Reachable only after register or
 * after login with an unverified account. Visitors with no session are kicked
 * back to /login; visitors who are already verified are kicked into the app.
 */
export default function VerifyEmailPage() {
  const router = useRouter();
  const { user, loading: authLoading, logout } = useAuth();
  const [resending, setResending] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);

  useEffect(() => {
    if (authLoading) return;
    if (user === null) {
      router.replace("/login");
      return;
    }
    if (user.email_verified_at !== null) {
      router.replace("/dashboard");
    }
  }, [authLoading, user, router]);

  const handleResend = async () => {
    if (resending) return;
    setResending(true);
    try {
      await resendVerificationEmail();
      toast.success("Verification email sent. Check your inbox.");
    } catch (err: unknown) {
      if (axios.isAxiosError(err)) {
        const status = err.response?.status;
        const data = err.response?.data as ApiError | undefined;
        if (status === 429) {
          toast.error(
            data?.message ??
              "A verification email was already sent recently. Please check your inbox or try again in a few minutes."
          );
        } else {
          toast.error(extractErrorMessage(err));
        }
      } else {
        toast.error(extractErrorMessage(err));
      }
    } finally {
      setResending(false);
    }
  };

  const handleLogout = async () => {
    if (loggingOut) return;
    setLoggingOut(true);
    try {
      await logout();
      router.replace("/login");
    } catch {
      // logout() always clears local state in its finally block — even on
      // network failure the user is effectively logged out client-side, so
      // proceed to /login regardless.
      router.replace("/login");
    }
  };

  // Loading or redirecting placeholder.
  if (authLoading || user === null || user.email_verified_at !== null) {
    return (
      <div className="auth-page">
        <div className="auth-card">
          <div
            className="auth-gate-loading"
            role="status"
            aria-live="polite"
            style={{ minHeight: "120px" }}
          >
            <span className="auth-gate-spinner" aria-hidden="true" />
            <span className="auth-gate-loading-text">Loading…</span>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="auth-page">
      <div className="auth-card">
        <div className="auth-header">
          <div className="auth-eyebrow">One more step</div>
          <h1 className="auth-title">VERIFY<br />EMAIL.</h1>
          <p className="auth-subtitle">
            We need to confirm it&apos;s really you before you can use the app.
          </p>
        </div>

        <div className="verify-email-card">
          <div className="verify-email-icon" aria-hidden="true">
            <Mail size={24} />
          </div>

          <p className="verify-email-message">
            We sent a verification link to <strong>{user.email}</strong>. Click
            the link in your inbox to activate your account. The link expires
            after a short time — request a new one below if needed.
          </p>

          <div className="verify-email-actions">
            <button
              type="button"
              onClick={handleResend}
              disabled={resending}
              className="btn-primary"
              style={{ width: "100%", justifyContent: "center" }}
            >
              {resending ? "Sending..." : "Resend verification email"}
            </button>
            <button
              type="button"
              onClick={handleLogout}
              disabled={loggingOut}
              className="verify-email-secondary"
            >
              {loggingOut ? "Logging out..." : "Log out"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
