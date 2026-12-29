"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMutation, useQuery } from "@tanstack/react-query";
import { QRCodeSVG } from "qrcode.react";
import axios from "axios";
import { toast } from "sonner";
import { useAuth } from "@/lib/context/AuthContext";
import { setup2faStart, setup2faConfirm } from "@/lib/api/auth";
import { PageHeader } from "@/components/ui/PageHeader";
import type { ValidationErrors } from "@/lib/types";

const RECOVERY_CODES_STORAGE_KEY = "pp_2fa_recovery_codes";

/**
 * `/settings/account/2fa-setup` — TOTP enrollment landing page.
 *
 * On mount, calls `POST /user/me/2fa/setup-start` to receive a fresh
 * secret + QR url. Renders the QR + a copyable secret. The user scans
 * it in their authenticator app, types the 6-digit code, and submits
 * to `POST /user/me/2fa/setup-confirm`. On success the recovery codes
 * are stashed in `sessionStorage` and the user is redirected to
 * `/settings/account/2fa-recovery-codes` so they can save the codes
 * exactly once.
 *
 * Two-Factor Auth Phase C (2026-04-25).
 */
export default function TwoFactorSetupPage() {
  const router = useRouter();
  const { user, updateUser } = useAuth();

  // Capture the initial 2FA state once at mount so the redirect-when-
  // confirmed guard doesn't fire after `setup-confirm` flips the flag
  // (which would race the navigation to /2fa-recovery-codes). The
  // user can only legitimately reach this page when 2FA is OFF; if
  // they reach it while ON, bounce them back and don't auto-start a
  // new secret.
  const [alreadyConfirmedAtMount] = useState(
    () => user?.two_factor_confirmed ?? false,
  );

  const [code, setCode] = useState("");
  const [fieldErrors, setFieldErrors] = useState<ValidationErrors>({});
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (alreadyConfirmedAtMount) {
      router.replace("/settings/account");
    }
  }, [alreadyConfirmedAtMount, router]);

  const startQuery = useQuery({
    queryKey: ["2fa", "setup-start"],
    queryFn: async () => {
      const res = await setup2faStart();
      return res.data;
    },
    enabled: !alreadyConfirmedAtMount,
    // Setup secrets are not idempotent on the server side — every call
    // generates a new secret. Don't refetch on focus / mount churn.
    staleTime: Infinity,
    gcTime: Infinity,
    retry: false,
  });

  const confirmMutation = useMutation({
    mutationFn: (raw: string) => setup2faConfirm({ code: raw }),
    onSuccess: (res) => {
      const codes = res.data.recovery_codes;
      try {
        sessionStorage.setItem(
          RECOVERY_CODES_STORAGE_KEY,
          JSON.stringify({ codes }),
        );
      } catch {
        // SessionStorage may be disabled. Surface the codes here so the
        // user doesn't lose them — fall back to a toast list and trust
        // them to capture the codes manually.
        toast.message("Recovery codes (save these now):", {
          description: codes.join("  "),
          duration: 60_000,
        });
        // Still flip the auth user so the settings panel reflects the
        // enabled state, then route home.
        if (user) updateUser({ ...user, two_factor_confirmed: true });
        router.replace("/settings/account");
        return;
      }
      if (user) updateUser({ ...user, two_factor_confirmed: true });
      router.replace("/settings/account/2fa-recovery-codes");
    },
    onError: (err) => {
      if (axios.isAxiosError(err) && err.response?.status === 422) {
        const errors = err.response.data?.errors as ValidationErrors | undefined;
        setFieldErrors(errors ?? { code: ["Invalid or expired code."] });
      } else {
        setFieldErrors({ code: ["Could not verify the code. Try again."] });
      }
    },
  });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (confirmMutation.isPending) return;
    setFieldErrors({});
    if (!/^\d{6}$/.test(code)) {
      setFieldErrors({ code: ["Enter the 6-digit code from your app."] });
      return;
    }
    confirmMutation.mutate(code);
  };

  const handleCopySecret = async () => {
    if (!startQuery.data) return;
    try {
      await navigator.clipboard.writeText(startQuery.data.secret);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      toast.error("Could not copy the secret. Select and copy it manually.");
    }
  };

  return (
    <>
      <PageHeader
        title="Set up authenticator"
        description="Scan the QR code in your authenticator app, then enter the 6-digit code it produces."
      />

      {startQuery.isLoading ? (
        <p className="settings-section-description">Loading…</p>
      ) : startQuery.isError || !startQuery.data ? (
        <div className="settings-section">
          <p className="settings-section-description">
            Could not start setup. Try again from{" "}
            <Link href="/settings/account" className="auth-inline-link">
              account settings
            </Link>
            .
          </p>
        </div>
      ) : (
        <div className="settings-section">
          <div className="twofactor-setup-grid">
            <div className="twofactor-setup-qr">
              <QRCodeSVG
                value={startQuery.data.qr_code_url}
                size={192}
                level="M"
                marginSize={2}
              />
            </div>
            <div className="twofactor-setup-secret">
              <p className="settings-section-description">
                Or enter this secret manually if your app does not support QR scanning.
              </p>
              <div className="twofactor-secret-row">
                <code className="twofactor-secret-code">
                  {startQuery.data.secret}
                </code>
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={handleCopySecret}
                >
                  {copied ? "Copied" : "Copy"}
                </button>
              </div>
            </div>
          </div>

          <form className="settings-form" onSubmit={handleSubmit} noValidate>
            <div className="settings-field">
              <label htmlFor="setup-code" className="settings-field-label">
                Verification code
              </label>
              <input
                id="setup-code"
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                pattern="\d{6}"
                maxLength={6}
                minLength={6}
                value={code}
                onChange={(e) => {
                  const next = e.target.value.replace(/\D/g, "").slice(0, 6);
                  setCode(next);
                }}
                className="settings-field-input"
                placeholder="123456"
                disabled={confirmMutation.isPending}
                aria-invalid={fieldErrors.code ? "true" : undefined}
                aria-describedby={fieldErrors.code ? "setup-code-error" : undefined}
                required
              />
              {fieldErrors.code && (
                <p
                  id="setup-code-error"
                  className="settings-field-error"
                  role="alert"
                >
                  {fieldErrors.code[0]}
                </p>
              )}
            </div>

            <div className="settings-form-actions" style={{ gap: 8 }}>
              <Link href="/settings/account" className="btn-secondary">
                Cancel
              </Link>
              <button
                type="submit"
                className="btn-primary"
                disabled={confirmMutation.isPending || code.length !== 6}
              >
                {confirmMutation.isPending ? "Verifying..." : "Verify and enable"}
              </button>
            </div>
          </form>
        </div>
      )}
    </>
  );
}
