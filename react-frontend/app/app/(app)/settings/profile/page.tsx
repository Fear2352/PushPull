"use client";

import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import axios from "axios";
import { CheckCircle2, AlertCircle, LogOut, History, Trash2 } from "lucide-react";
import { PageHeader } from "@/components/ui/PageHeader";
import { LogoutOthersDialog } from "@/components/settings/LogoutOthersDialog";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { useAuth } from "@/lib/context/AuthContext";
import { useSearchHistory } from "@/lib/hooks/useSearchHistory";
import { updateAuthProfile } from "@/lib/api/auth";
import type { User } from "@/lib/types";

const BIO_MAX_LENGTH = 500;

interface UpdateProfileResponse {
  data: User;
}

export default function ProfileSettingsPage() {
  const { user, updateUser } = useAuth();
  const queryClient = useQueryClient();

  // Local form state, hydrated once from the auth context. We do NOT mirror
  // the auth user with a `useEffect` — instead we hydrate via the React 19
  // "set state during render" pattern so the rule
  // `react-hooks/set-state-in-effect` stays happy.
  const [bio, setBio] = useState<string>(user?.bio ?? "");
  const [hydratedFor, setHydratedFor] = useState<number | null>(user?.id ?? null);
  if (user && user.id !== hydratedFor) {
    // The auth user changed (login as a different account, etc.) — re-hydrate.
    setHydratedFor(user.id);
    setBio(user.bio ?? "");
  }

  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [showLogoutOthers, setShowLogoutOthers] = useState(false);
  const [confirmClearHistory, setConfirmClearHistory] = useState(false);

  const { history, clearHistory } = useSearchHistory();

  const updateMutation = useMutation<UpdateProfileResponse, unknown, string>({
    mutationFn: async (newBio: string) => {
      const res = await updateAuthProfile({
        bio: newBio.length === 0 ? null : newBio,
      });
      return res.data;
    },
    onSuccess: (response) => {
      // The response is `{ data: User }`. Push the fresh user into the
      // AuthContext so the sidebar / profile page reflect the change
      // without a network round trip.
      updateUser(response.data);
      // Invalidate any cached profile pages so a tab open on the user's
      // profile picks up the new bio on its next visit.
      queryClient.invalidateQueries({
        queryKey: ["user", "profile", response.data.username],
      });
      setFieldErrors({});
      toast.success("Profile updated.");
    },
    onError: (error) => {
      // 422 → render inline. Other errors are surfaced by the global
      // MutationCache toast in lib/queryClient.ts.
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
    if (updateMutation.isPending) return;
    if (bio.length > BIO_MAX_LENGTH) {
      setFieldErrors({ bio: `Bio must be at most ${BIO_MAX_LENGTH} characters.` });
      return;
    }
    setFieldErrors({});
    updateMutation.mutate(bio);
  };

  if (!user) {
    // RequireAuth gates the layout, but TypeScript needs the narrowing.
    return null;
  }

  const verified = user.email_verified_at !== null;

  return (
    <>
      <PageHeader
        title="Profile"
        description="Update your public profile."
      />

      <form className="settings-form" onSubmit={handleSubmit} noValidate>
        <div className="settings-readonly-field">
          <span className="settings-field-label">Username</span>
          <p className="settings-readonly-value">{user.username}</p>
          <p className="settings-field-hint">
            Usernames cannot be changed.
          </p>
        </div>

        <div className="settings-readonly-field">
          <span className="settings-field-label">Email</span>
          <div className="settings-readonly-row">
            <p className="settings-readonly-value">{user.email}</p>
            <span
              className={
                verified
                  ? "settings-email-status settings-email-status--verified"
                  : "settings-email-status settings-email-status--unverified"
              }
            >
              {verified ? (
                <>
                  <CheckCircle2 size={14} aria-hidden="true" /> Verified
                </>
              ) : (
                <>
                  <AlertCircle size={14} aria-hidden="true" /> Unverified
                </>
              )}
            </span>
          </div>
        </div>

        <div className="settings-field">
          <label htmlFor="settings-bio" className="settings-field-label">
            Bio
          </label>
          <textarea
            id="settings-bio"
            value={bio}
            onChange={(e) => setBio(e.target.value)}
            maxLength={BIO_MAX_LENGTH + 50 /* allow over-typing for UX, validate on submit */}
            rows={5}
            className="settings-field-input settings-field-textarea"
            placeholder="Tell people a bit about yourself..."
            aria-invalid={fieldErrors.bio ? "true" : undefined}
            aria-describedby={
              fieldErrors.bio ? "settings-bio-error" : "settings-bio-help"
            }
          />
          <div className="settings-field-meta">
            <span
              id="settings-bio-help"
              className={
                bio.length > BIO_MAX_LENGTH
                  ? "settings-field-counter settings-field-counter--over"
                  : "settings-field-counter"
              }
              aria-live="polite"
            >
              {bio.length} / {BIO_MAX_LENGTH}
            </span>
          </div>
          {fieldErrors.bio ? (
            <p
              id="settings-bio-error"
              className="settings-field-error"
              role="alert"
            >
              {fieldErrors.bio}
            </p>
          ) : null}
        </div>

        <div className="settings-form-actions">
          <button
            type="submit"
            className="btn-primary"
            disabled={updateMutation.isPending || bio.length > BIO_MAX_LENGTH}
          >
            {updateMutation.isPending ? "Saving..." : "Save changes"}
          </button>
        </div>
      </form>

      <hr className="settings-divider" />

      <section className="settings-section">
        <h2 className="settings-section-title">Sessions</h2>
        <p className="settings-section-description">
          Sign out of every other device where you&apos;re currently logged in.
          You&apos;ll stay signed in here.
        </p>
        <button
          type="button"
          className="btn-ghost"
          onClick={() => setShowLogoutOthers(true)}
        >
          <LogOut size={14} aria-hidden="true" /> Logout from all devices
        </button>
      </section>

      <hr className="settings-divider" />

      <section className="settings-section">
        <h2 className="settings-section-title">
          <History size={16} aria-hidden="true" /> Search history
        </h2>
        <p className="settings-section-description">
          Recent searches you type into the discover bar are remembered on
          this device so they can be recalled quickly. Stored locally in
          IndexedDB — never sent to the server.
          {history.length > 0 ? (
            <>
              {" "}Currently storing <strong>{history.length}</strong>{" "}
              {history.length === 1 ? "entry" : "entries"}.
            </>
          ) : null}
        </p>
        <button
          type="button"
          className="btn-ghost settings-clear-history"
          onClick={() => setConfirmClearHistory(true)}
          disabled={history.length === 0}
        >
          <Trash2 size={14} aria-hidden="true" />
          Clear search history
        </button>
      </section>

      {showLogoutOthers ? (
        <LogoutOthersDialog onClose={() => setShowLogoutOthers(false)} />
      ) : null}

      {confirmClearHistory ? (
        <ConfirmDialog
          title="Clear search history?"
          message="This removes every recent search stored on this device. It cannot be undone, but it only affects this browser."
          confirmLabel="Clear"
          variant="danger"
          onConfirm={async () => {
            await clearHistory();
            setConfirmClearHistory(false);
          }}
          onCancel={() => setConfirmClearHistory(false)}
        />
      ) : null}
    </>
  );
}
