"use client";

import { useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import axios from "axios";
import { PageHeader } from "@/components/ui/PageHeader";
import { confirmAccountDeletion } from "@/lib/api/auth";
import { clearSession } from "@/lib/auth/clearSession";

/**
 * Client component for `/settings/account/confirm-delete`
 * (`delete_account.md` Phase B.3).
 *
 * Reads `?token=&email=` from the URL, posts to
 * `POST /user/me/delete-confirm`, and on success drops the React Query cache
 * + clears the AuthContext user before redirecting to `/?account-deleted=1`
 * (the home page consumes that param via a one-shot toast — see the
 * `(marketing)` group for the toast wiring).
 *
 * Failure paths:
 *  - 422 with field `token` (bad/expired/email-mismatch) → inline error
 *    pointing the user back to `/settings/account` for a fresh request.
 *  - 401 (session expired between issuing the link and clicking confirm) →
 *    redirected to login by the global axios interceptor.
 *  - Anything else falls through to the global mutation cache toast.
 */
export function ConfirmDeleteClient() {
  const searchParams = useSearchParams();
  const queryClient = useQueryClient();

  const token = searchParams.get("token") ?? "";
  const email = searchParams.get("email") ?? "";

  const [error, setError] = useState<string | null>(null);

  const mutation = useMutation({
    mutationFn: () => confirmAccountDeletion({ token, email }),
    onSuccess: () => {
      // Backend already invalidated the session + Sanctum tokens inside the
      // cascade transaction. We deliberately:
      //   1. Drop the React Query cache (no stale "your library" / "your
      //      logs" data leaks across the deletion boundary).
      //   2. Hard-navigate via `window.location.assign` rather than
      //      `router.replace`, leaving the `(app)` shell deterministically
      //      before any React-side auth state can race the navigation.
      //
      // We do NOT call AuthContext's `logout()`. Calling it would POST
      // `/auth/logout`, which 401s (session is already gone). The axios
      // interceptor in `apiConfig.ts` reacts to that 401 by setting
      // `window.location.href = "/login"` — overriding our intended
      // landing on `/?account-deleted=1`. The marketing home's mounting
      // `AuthContext` runs its own `getAuthUser()` session probe on
      // mount, which the interceptor recognises as a session probe and
      // exempts from the redirect; the probe's 401 then dispatches
      // `AUTH_UNAUTHORIZED_EVENT` so the user is cleared cleanly without
      // the destructive `/login` redirect.
      clearSession(queryClient);
      window.location.assign("/?account-deleted=1");
    },
    onError: (err) => {
      if (axios.isAxiosError(err) && err.response?.status === 422) {
        const errors = (err.response.data?.errors ?? {}) as Record<
          string,
          string[]
        >;
        const tokenError = errors.token?.[0];
        setError(
          tokenError ??
            "This link is invalid or has expired. Open the Account settings page and request a new confirmation email."
        );
        return;
      }
      // 401 handled by the axios interceptor (redirect to login).
      // Anything else falls through to the global mutation cache toast.
      setError("Something went wrong. Please try again.");
    },
  });

  // Missing query params — defensive (the email link should always carry
  // both). Surface a clean error rather than firing a 422 at the API.
  const linkInvalid = token.length === 0 || email.length === 0;

  return (
    <>
      <PageHeader
        title="Confirm permanent account deletion"
        description="Click confirm to permanently delete your account, all your assets, and all your workout logs. This cannot be undone."
      />

      <section
        className="settings-danger-zone"
        aria-labelledby="confirm-delete-heading"
      >
        <h2
          id="confirm-delete-heading"
          className="settings-danger-zone-heading"
        >
          Permanent deletion
        </h2>
        <p className="settings-danger-zone-row-body">
          This permanently removes your Push-Pull account and every asset you
          own (exercises, bundles, workouts, programs, and all their commits),
          every workout log, every star, and every follow.{" "}
          <strong>This cannot be undone.</strong>
        </p>

        {linkInvalid ? (
          <p className="settings-field-error" role="alert">
            This link is missing required information. Open the Account
            settings page and request a new confirmation email.
          </p>
        ) : null}

        {error ? (
          <p className="settings-field-error" role="alert">
            {error}
          </p>
        ) : null}

        <div className="settings-danger-zone-row">
          <Link
            href="/settings/account"
            className="btn-ghost"
            aria-label="Cancel and keep my account"
          >
            Cancel — keep my account
          </Link>
          <button
            type="button"
            className="btn-danger"
            onClick={() => {
              setError(null);
              mutation.mutate();
            }}
            disabled={mutation.isPending || linkInvalid}
          >
            {mutation.isPending
              ? "Deleting..."
              : "Yes, delete my account permanently"}
          </button>
        </div>
      </section>
    </>
  );
}
