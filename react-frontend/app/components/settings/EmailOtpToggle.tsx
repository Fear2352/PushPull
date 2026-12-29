"use client";

import { useMutation } from "@tanstack/react-query";
import { toast } from "sonner";
import axios from "axios";
import { useAuth } from "@/lib/context/AuthContext";
import { enableEmailOtp, disableEmailOtp } from "@/lib/api/auth";

/**
 * Toggle for the user's `email_otp_enabled` flag.
 *
 * Reads the current state from the auth user (`user.email_otp_enabled`).
 * Click → POSTs `/user/me/email-otp/{enable|disable}` and rolls the
 * fresh user resource back into AuthContext so any other component
 * that reads `email_otp_enabled` updates without a refetch.
 *
 * Two-Factor Auth Phase B (2026-04-25).
 */
export function EmailOtpToggle() {
  const { user, updateUser } = useAuth();
  const enabled = user?.email_otp_enabled ?? false;
  const verified = user?.email_verified_at !== null;

  const enableMutation = useMutation({
    mutationFn: enableEmailOtp,
    onSuccess: (res) => {
      updateUser(res.data.data);
      toast.success("Email login codes enabled.");
    },
    onError: (err) => {
      const message =
        axios.isAxiosError(err) && err.response?.status === 422
          ? "Verify your email before enabling email codes."
          : "Could not enable email codes. Try again.";
      toast.error(message);
    },
  });

  const disableMutation = useMutation({
    mutationFn: disableEmailOtp,
    onSuccess: (res) => {
      updateUser(res.data.data);
      toast.success("Email login codes disabled.");
    },
    onError: () => {
      toast.error("Could not disable email codes. Try again.");
    },
  });

  const isPending = enableMutation.isPending || disableMutation.isPending;

  const handleClick = () => {
    if (isPending) return;
    if (enabled) {
      disableMutation.mutate();
    } else {
      enableMutation.mutate();
    }
  };

  return (
    <div className="settings-section">
      <h2 className="settings-section-title">Two-factor authentication</h2>
      <p className="settings-section-description">
        Add a second step to every sign-in. We&apos;ll email you a 6-digit
        code that expires in 10 minutes — you&apos;ll need both your
        password and the code to log in.
      </p>
      <div className="email-otp-toggle-row">
        <div className="email-otp-toggle-label">
          <strong>Email codes</strong>
          <p className="settings-section-description">
            {enabled
              ? "Enabled — you'll receive a code by email at every login."
              : verified
                ? "Disabled — sign in with just your password."
                : "Verify your email first to enable this option."}
          </p>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={enabled}
          aria-label={
            enabled
              ? "Disable email login codes"
              : "Enable email login codes"
          }
          className="email-otp-switch"
          data-checked={enabled}
          disabled={isPending || (!verified && !enabled)}
          onClick={handleClick}
        >
          <span className="email-otp-switch-thumb" aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}
