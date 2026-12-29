"use client";

import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { toast } from "sonner";
import axios from "axios";
import { PageHeader } from "@/components/ui/PageHeader";
import { changePassword } from "@/lib/api/auth";
import { DangerZone } from "@/components/settings/DangerZone";
import { EmailOtpToggle } from "@/components/settings/EmailOtpToggle";
import { TwoFactorSection } from "@/components/settings/TwoFactorSection";

const PASSWORD_MIN = 8;

interface ChangePasswordPayload {
  current_password: string;
  password: string;
  password_confirmation: string;
}

export default function AccountSettingsPage() {
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  const mutation = useMutation({
    mutationFn: (data: ChangePasswordPayload) => changePassword(data),
    onSuccess: () => {
      toast.success("Password changed. All other devices have been signed out.");
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      setFieldErrors({});
    },
    onError: (error) => {
      if (axios.isAxiosError(error) && error.response?.status === 422) {
        const errors = (error.response.data?.errors ?? {}) as Record<
          string,
          string[]
        >;
        const flat: Record<string, string> = {};
        for (const [field, messages] of Object.entries(errors)) {
          if (Array.isArray(messages) && messages.length > 0) {
            flat[field] = messages[0];
          }
        }
        setFieldErrors(flat);
      }
    },
  });

  const handleSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (mutation.isPending) return;

    // ── Client-side validation ──
    // Mirrors the server rules so the user gets immediate feedback
    // without a round trip. Server is still authoritative.
    const errors: Record<string, string> = {};
    if (currentPassword.length === 0) {
      errors.current_password = "Current password is required.";
    }
    if (newPassword.length < PASSWORD_MIN) {
      errors.password = `New password must be at least ${PASSWORD_MIN} characters.`;
    }
    if (newPassword !== confirmPassword) {
      errors.password = "Passwords do not match.";
    }
    if (Object.keys(errors).length > 0) {
      setFieldErrors(errors);
      return;
    }

    setFieldErrors({});
    mutation.mutate({
      current_password: currentPassword,
      password: newPassword,
      password_confirmation: confirmPassword,
    });
  };

  return (
    <>
      <PageHeader
        title="Account"
        description="Change the password used to sign in."
      />

      <form className="settings-form" onSubmit={handleSubmit} noValidate>
        <div className="settings-field">
          <label
            htmlFor="settings-current-password"
            className="settings-field-label"
          >
            Current password
          </label>
          <input
            id="settings-current-password"
            type="password"
            value={currentPassword}
            onChange={(e) => setCurrentPassword(e.target.value)}
            autoComplete="current-password"
            className="settings-field-input"
            aria-invalid={fieldErrors.current_password ? "true" : undefined}
            aria-describedby={
              fieldErrors.current_password
                ? "settings-current-password-error"
                : undefined
            }
            disabled={mutation.isPending}
            required
          />
          {fieldErrors.current_password ? (
            <p
              id="settings-current-password-error"
              className="settings-field-error"
              role="alert"
            >
              {fieldErrors.current_password}
            </p>
          ) : null}
        </div>

        <div className="settings-field">
          <label
            htmlFor="settings-new-password"
            className="settings-field-label"
          >
            New password
          </label>
          <input
            id="settings-new-password"
            type="password"
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
            autoComplete="new-password"
            className="settings-field-input"
            aria-invalid={fieldErrors.password ? "true" : undefined}
            aria-describedby={
              fieldErrors.password
                ? "settings-new-password-error"
                : "settings-new-password-help"
            }
            disabled={mutation.isPending}
            required
            minLength={PASSWORD_MIN}
          />
          <p
            id="settings-new-password-help"
            className="settings-field-hint"
          >
            At least {PASSWORD_MIN} characters.
          </p>
          {fieldErrors.password ? (
            <p
              id="settings-new-password-error"
              className="settings-field-error"
              role="alert"
            >
              {fieldErrors.password}
            </p>
          ) : null}
        </div>

        <div className="settings-field">
          <label
            htmlFor="settings-confirm-password"
            className="settings-field-label"
          >
            Confirm new password
          </label>
          <input
            id="settings-confirm-password"
            type="password"
            value={confirmPassword}
            onChange={(e) => setConfirmPassword(e.target.value)}
            autoComplete="new-password"
            className="settings-field-input"
            disabled={mutation.isPending}
            required
            minLength={PASSWORD_MIN}
          />
        </div>

        <div className="settings-form-actions">
          <button
            type="submit"
            className="btn-primary"
            disabled={mutation.isPending}
          >
            {mutation.isPending ? "Saving..." : "Change password"}
          </button>
        </div>
      </form>

      <hr className="settings-divider" />

      <EmailOtpToggle />

      <TwoFactorSection />

      <DangerZone />
    </>
  );
}
