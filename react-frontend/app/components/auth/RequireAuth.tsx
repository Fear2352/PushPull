"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { useAuth } from "@/lib/context/AuthContext";

/**
 * Guards children behind a verified-user check. Used by `app/(app)/layout.tsx`
 * to keep all authenticated pages behind the same gate. While the initial
 * session-restoration call is in flight, a neutral spinner is shown so a
 * fast-loading page does not flash the login screen on every refresh.
 *
 * Redirect rules:
 *  - `user === null`            → `/login`
 *  - `user.email_verified_at`   → `/verify-email`  (account exists but no email confirmed)
 *  - otherwise                  → render children
 *
 * The redirect side effect runs inside `useEffect` so React is happy with the
 * render contract. Returning `null` while waiting avoids a render-then-redirect
 * flicker.
 */
export function RequireAuth({ children }: { children: React.ReactNode }) {
  const { user, loading } = useAuth();
  const router = useRouter();

  useEffect(() => {
    if (loading) return;
    if (user === null) {
      router.replace("/login");
      return;
    }
    if (user.email_verified_at === null) {
      router.replace("/verify-email");
    }
  }, [loading, user, router]);

  if (loading) {
    return (
      <div className="auth-gate-loading" role="status" aria-live="polite">
        <span className="auth-gate-spinner" aria-hidden="true" />
        <span className="auth-gate-loading-text">Loading…</span>
      </div>
    );
  }

  if (user === null || user.email_verified_at === null) {
    // Render nothing while the redirect is in flight. The next paint will be
    // the destination route, which mounts inside its own layout.
    return null;
  }

  return <>{children}</>;
}
